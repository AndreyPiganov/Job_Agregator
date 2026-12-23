import { telegramConfig, telegramLogin } from './telegram-login';
import { experienceMonths, readDetails, type StoredDetails } from '../../resume/utils/resume-details';
import { Injectable } from '@nestjs/common';
import { UserApplicationError as AppError } from '../../../common/errors/user-application.error';
import type { ApplicationSettings as Settings, ApplicationVacancy as Vacancy } from '../../../generated/prisma/client';
import type {
  ApplicationConnectionStatus,
  ApplicationSettings,
  ApplicationVacancy,
  ApplicationVacancyInput,
  UpdateSettingsRequest,
} from '../../../generated/user/v1/applications';
import { ApplicationIntegrations } from '../clients/application-integrations';
import { ApplicationRepository } from '../repositories/application.repository';
import {
  editable,
  hashCode,
  hasResumeExperience,
  hhVacancyUrl,
  modes,
  openSession,
  pairingCode,
  sealSession,
  telegramEvents,
  tracks,
  workFormats,
} from '../utils/application-policy';

@Injectable()
export class ApplicationService {
  constructor(
    private readonly repo: ApplicationRepository,
    private readonly integrations: ApplicationIntegrations,
  ) {}

  async workspace(userId: string) {
    const [settings, vacancies] = await Promise.all([this.repo.settings(userId), this.repo.list(userId)]);
    const hhResumes =
      settings.hhSession && settings.hhResumeIds.length
        ? await this.repo.listHhResumes(userId, settings.hhResumeIds)
        : [];
    return {
      settings: toSettings(settings),
      vacancies: vacancies.map(toVacancy),
      connections: this.connections(settings),
      telegram_preferences: { disabled_events: settings.telegramDisabledEvents },
      resumes: hhResumes.map(toHhResume),
    };
  }

  /**
   * Returns the stored browser session state for HH.ru parsing.
   * Used by gateway to trigger vacancy parsing via hh_browser_service.
   */
  async getHhSession(userId: string): Promise<{ storage_state: string; connected: boolean }> {
    const settings = await this.repo.settings(userId);
    return {
      storage_state: settings.hhSession ?? '',
      connected: Boolean(settings.hhSession),
    };
  }

  async settings({ user_id: userId, settings, telegram_preferences, analysis_resume_id }: UpdateSettingsRequest) {
    if ([settings, telegram_preferences, analysis_resume_id].filter((value) => value != null).length !== 1) {
      throw AppError.invalidArgument('Выбери один набор настроек.');
    }

    if (telegram_preferences) {
      const { disabled_events } = telegram_preferences;
      if (disabled_events.some((event) => !telegramEvents.includes(event))) {
        throw AppError.invalidArgument('Неизвестный тип уведомления.');
      }
      await this.repo.settings(userId);
      await this.repo.updateSettings(userId, { telegramDisabledEvents: [...new Set(disabled_events)] });
      return this.workspace(userId);
    }

    if (analysis_resume_id != null) {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(analysis_resume_id)) {
        throw AppError.invalidArgument('Выбери резюме из своего списка.');
      }
      const resume = await this.repo.resume(userId, analysis_resume_id);
      if (!resume) throw AppError.notFound('Резюме');
      if (!hasResumeExperience(resume)) throw AppError.invalidArgument('Добавь опыт и навыки в резюме.');
      await this.repo.settings(userId);
      await this.repo.updateSettings(userId, { resumeId: analysis_resume_id });
      return this.workspace(userId);
    }

    if (
      !settings ||
      settings.tracks.some((track) => !tracks.includes(track)) ||
      !modes.includes(settings.mode) ||
      settings.minimum_match < 85 ||
      settings.minimum_match > 100 ||
      settings.daily_limit < 1 ||
      settings.daily_limit > 20 ||
      settings.minimum_salary_rub > 10_000_000
    ) {
      throw AppError.invalidArgument('Проверь направления, зарплату, порог мэтча и дневной лимит.');
    }
    const current = await this.repo.settings(userId);
    if (settings.resume_id) {
      const resume = await this.repo.resume(userId, settings.resume_id);
      if (!resume) throw AppError.notFound('Резюме');
      if (!hasResumeExperience(resume)) throw AppError.invalidArgument('Добавь опыт и навыки в резюме.');
    }
    if (settings.hh_resume_id && !current.hhResumeIds.includes(settings.hh_resume_id)) {
      throw AppError.invalidArgument('Выбери резюме из подключённого аккаунта HH.');
    }
    if (settings.mode !== 'draft' && (!this.integrations.liveEnabled || !current.hhSession || !settings.hh_resume_id)) {
      throw AppError.failedPrecondition('Для отправки нужны включённый worker, сессия HH и выбранное резюме HH.');
    }
    if (settings.mode === 'auto' && (!settings.resume_id || !this.integrations.modelConfigured)) {
      throw AppError.failedPrecondition('Для автооткликов нужны резюме с фактами и настроенная модель.');
    }
    await this.repo.updateSettings(userId, {
      tracks: [...new Set(settings.tracks)],
      minimumSalary: settings.minimum_salary_rub,
      remoteOnly: settings.remote_only,
      minimumMatch: settings.minimum_match,
      dailyLimit: settings.daily_limit,
      resumeId: settings.resume_id || null,
      hhResumeId: settings.hh_resume_id || null,
      mode: settings.mode,
    });
    return this.workspace(userId);
  }

  async save(userId: string, vacancy?: ApplicationVacancyInput, source = 'manual') {
    const hh = vacancy && hhVacancyUrl(vacancy.url);
    if (
      !vacancy ||
      !hh ||
      !workFormats.includes(vacancy.work_format || 'unknown') ||
      vacancy.title.length > 240 ||
      vacancy.description.length > 20_000 ||
      vacancy.salary_max_rub > 10_000_000
    ) {
      throw AppError.invalidArgument('Укажи ссылку на вакансию HH и проверь поля.');
    }
    await this.repo.settings(userId);
    return toVacancy(
      await this.repo.save(userId, hh.id, {
        url: hh.url,
        title: vacancy.title.trim() || `Вакансия HH №${hh.id}`,
        description: vacancy.description.trim(),
        salaryMax: vacancy.salary_max_rub || null,
        workFormat: vacancy.work_format || 'unknown',
        source,
      }),
    );
  }

  async draft(userId: string, id: string) {
    return this.change(userId, id, editable, { state: 'new', reason: '', score: null, gaps: [], notifiedAt: null });
  }

  async review(userId: string, id: string, coverLetter: string, queue: boolean) {
    const letter = coverLetter.trim();
    if (!letter || letter.length > 3000) throw AppError.invalidArgument('Добавь письмо до 3000 символов.');
    if (queue) {
      const settings = await this.repo.settings(userId);
      if (!this.integrations.liveEnabled || !settings.hhSession || !settings.hhResumeId || settings.mode === 'draft') {
        throw AppError.failedPrecondition('Подключи HH, выбери резюме и включи отправку в настройках.');
      }
    }
    return this.change(userId, id, editable, {
      state: queue ? 'approved' : 'draft',
      coverLetter: letter,
      reason: '',
      notifiedAt: null,
    });
  }

  telegramLogin(userId:string,state:string,code:string) {
    return telegramLogin(this.repo,userId,state,code);
  }

  async code(userId: string, provider: string) {
    await this.repo.settings(userId);
    const code = pairingCode();
    const expires = new Date(Date.now() + 10 * 60_000);
    if (provider === 'hh') {
      if (!this.integrations.browserConfigured) {
        throw AppError.failedPrecondition('Для подключения HH настрой браузерный сервис и ключ сессий.');
      }
      await this.repo.updateSettings(userId, { hhCodeHash: hashCode(code), hhCodeExpires: expires });
      return { code, url: '', expires_in: 600 };
    }
    const bot = process.env.APPLICATION_TELEGRAM_BOT;
    if (provider !== 'telegram' || !bot || !/^\w{5,32}$/.test(bot) || !process.env.APPLICATION_TELEGRAM_TOKEN) {
      throw AppError.failedPrecondition('Для подключения Telegram настрой имя и токен бота.');
    }
    await this.repo.updateSettings(userId, { telegramCodeHash: hashCode(code), telegramCodeExpires: expires });
    return { code, url: `https://t.me/${bot}?start=${code}`, expires_in: 600 };
  }

  async connectHh(code: string, storageState: string) {
    if (
      !this.integrations.browserConfigured ||
      !/^[\w-]{32}$/.test(code) ||
      !storageState ||
      storageState.length > 256_000
    ) {
      throw AppError.invalidArgument('Некорректные данные подключения HH.');
    }
    const hash = hashCode(code);
    const pending = await this.repo.findHhCode(hash);
    if (!pending) throw AppError.notFound('Код подключения');
    const ids = await this.integrations.verifyHh(storageState).catch(() => []);
    if (!ids.length) throw AppError.failedPrecondition('На HH не подтверждён вход или нет резюме.');
    const saved = await this.repo.finishHh(pending.userId, hash, sealSession(pending.userId, storageState), ids);
    if (!saved) throw AppError.notFound('Код подключения');
    await this.syncHhResumes(pending.userId, storageState);
    return this.connections(await this.repo.settings(pending.userId));
  }

  async disconnect(userId: string, provider: string) {
    await this.repo.settings(userId);
    if (provider === 'hh') {
      return this.connections(
        await this.repo.updateSettings(userId, {
          mode: 'draft',
          hhSession: null,
          hhResumeId: null,
          hhResumeIds: [],
          hhCodeHash: null,
          hhCodeExpires: null,
        }),
      );
    }
    if (provider === 'telegram') {
      return this.connections(
        await this.repo.updateSettings(userId, {
          telegramChatId: null,
          telegramCodeHash: null,
          telegramCodeExpires: null,
        }),
      );
    }
    if (provider === 'habr') {
      return this.connections(await this.repo.updateSettings(userId, { habrSession: null }));
    }
    throw AppError.invalidArgument('Неизвестный провайдер.');
  }

  async startHhConnection(userId: string, identifier: string): Promise<string> {
    await this.repo.settings(userId);
    if (!this.integrations.browserConfigured) {
      throw AppError.failedPrecondition('Для подключения HH настрой браузерный сервис и ключ сессий.');
    }
    if (!identifier || identifier.length > 320) {
      throw AppError.invalidArgument('Укажи email или телефон для входа на hh.ru.');
    }
    return this.integrations.startHhConnection(userId, identifier).catch(() => {
      throw AppError.failedPrecondition('Не удалось начать привязку HH. Попробуй позже.');
    });
  }

  async verifyHhConnection(connectId: string, code: string, userId: string): Promise<ApplicationConnectionStatus> {
    if (!this.integrations.browserConfigured) {
      throw AppError.failedPrecondition('Для подключения HH настрой браузерный сервис и ключ сессий.');
    }
    if (!connectId || !code || !/^\d{4,8}$/.test(code)) {
      throw AppError.invalidArgument('Некорректные данные подключения HH.');
    }
    const result = await this.integrations.finishHhConnection(connectId, code, userId).catch(() => {
      throw AppError.failedPrecondition('Вход в HH не подтверждён или срок привязки истёк. Начни заново.');
    });
    await this.repo.updateSettings(userId, {
      hhSession: sealSession(userId, result.storage_state),
      hhResumeIds: result.resume_ids,
      hhResumeId: result.resume_ids.length === 1 ? result.resume_ids[0] : null,
      hhCodeHash: null,
      hhCodeExpires: null,
      mode: 'draft',
    });
    await this.syncHhResumes(userId, result.storage_state);
    return this.connections(await this.repo.settings(userId));
  }

  // --- Habr Карьера: привязка по email + пароль (без кода из СМС) ---

  /** Этап 1: открыть форму входа Habr и получить connect_id. */
  async startHabrConnection(userId: string): Promise<string> {
    await this.repo.settings(userId);
    if (!this.integrations.browserConfigured) {
      throw AppError.failedPrecondition('Для подключения Habr Карьера настрой браузерный сервис и ключ сессий.');
    }
    return this.integrations.startHabrConnection(userId).catch(() => {
      throw AppError.failedPrecondition('Не удалось начать привязку Habr Карьера. Попробуй позже.');
    });
  }

  /** Этап 2: ввести email и пароль, сохранить сессию Habr. */
  async verifyHabrConnection(connectId: string, email: string, password: string, userId: string): Promise<ApplicationConnectionStatus> {
    if (!this.integrations.browserConfigured) {
      throw AppError.failedPrecondition('Для подключения Habr Карьера настрой браузерный сервис и ключ сессий.');
    }
    if (!connectId || !email || !password || email.length > 320 || password.length > 200) {
      throw AppError.invalidArgument('Некорректные данные подключения Habr Карьера.');
    }
    const result = await this.integrations.finishHabrConnection(connectId, email, password, userId).catch(() => {
      throw AppError.failedPrecondition('Вход в Habr Карьеру не подтверждён или срок привязки истёк. Начни заново.');
    });
    await this.repo.saveHabrSession(userId, sealSession(userId, result.storage_state));
    return this.connections(await this.repo.settings(userId));
  }

  /** Отключить аккаунт Habr Карьера (очистить сессию). */
  async disconnectHabr(userId: string): Promise<ApplicationConnectionStatus> {
    await this.repo.settings(userId);
    return this.connections(await this.repo.updateSettings(userId, { habrSession: null }));
  }

  // Import after linking is best effort. A manual refresh must report failures.
  private async syncHhResumes(userId: string, storageState: string, expectedSession?: string) {
    try {
      const session = expectedSession ?? (await this.repo.settings(userId)).hhSession;
      if (!session || (!expectedSession && openSession(userId, session) !== storageState)) return false;
      const resumes = await this.integrations.resumes(storageState);
      return await this.repo.syncHhResumes(userId, session, resumes);
    } catch {
      return false;
    }
  }

  async resyncHh(userId: string): Promise<ApplicationConnectionStatus> {
    const { hhSession } = await this.repo.settings(userId);
    if (!hhSession) throw AppError.failedPrecondition('Сначала подключи аккаунт hh.ru.');
    let storageState: string;
    try {
      storageState = openSession(userId, hhSession);
    } catch {
      throw AppError.failedPrecondition('Не удалось открыть сессию HH. Переподключи аккаунт.');
    }
    if (!(await this.syncHhResumes(userId, storageState, hhSession))) {
      throw AppError.failedPrecondition(
        'Не удалось обновить резюме HH. Предыдущий список сохранён. Проверь вход на HH и повтори.',
      );
    }
    return this.connections(await this.repo.settings(userId));
  }

  private connections(settings: Settings): ApplicationConnectionStatus {
    return {
      hh_connected: Boolean(settings.hhSession),
      hh_resume_ids: settings.hhResumeIds,
      habr_connected: Boolean(settings.habrSession),
      telegram_connected: Boolean(settings.telegramChatId),
      telegram_oidc_available: Boolean(telegramConfig()),
      telegram_bot_available: Boolean(process.env.APPLICATION_TELEGRAM_BOT && process.env.APPLICATION_TELEGRAM_TOKEN),
      live_enabled: this.integrations.liveEnabled,
      ai_available: this.integrations.modelConfigured,
    };
  }

  private async change(
    userId: string,
    id: string,
    states: string[],
    data: Parameters<ApplicationRepository['transition']>[3],
  ) {
    if (!(await this.repo.transition(userId, id, states, data))) {
      if (!(await this.repo.get(userId, id))) throw AppError.notFound('Вакансия');
      throw AppError.failedPrecondition('Действие недоступно для текущего статуса отклика.');
    }
    const updated = await this.repo.get(userId, id);
    if (!updated) throw AppError.notFound('Вакансия');
    return toVacancy(updated);
  }
}

function toHhResume(
  resume: StoredDetails & {
    id: string;
    title: string | null;
    about: string | null;
    viewsCount: number;
    invitationsCount: number;
    hhResumeId: string | null;
  },
) {
  return {
    id: resume.hhResumeId ?? resume.id,
    title: resume.title ?? '',
    description: resume.about ?? '',
    details: readDetails(resume),
    total_experience_months: experienceMonths(resume),
    views: resume.viewsCount,
    invitations: resume.invitationsCount,
    url: resume.hhResumeId ? 'https://hh.ru/resume/' + resume.hhResumeId : '',
    source: 'hh',
  };
}

function toSettings(settings: Settings): ApplicationSettings {
  return {
    tracks: settings.tracks,
    minimum_salary_rub: settings.minimumSalary,
    remote_only: settings.remoteOnly,
    minimum_match: settings.minimumMatch,
    daily_limit: settings.dailyLimit,
    mode: settings.mode,
    resume_id: settings.resumeId ?? '',
    hh_resume_id: settings.hhResumeId ?? '',
  };
}

function toVacancy(vacancy: Vacancy): ApplicationVacancy {
  return {
    id: vacancy.id,
    hh_id: vacancy.hhId,
    url: vacancy.url,
    title: vacancy.title,
    description: vacancy.description,
    salary_max_rub: vacancy.salaryMax ?? 0,
    work_format: vacancy.workFormat,
    state: vacancy.state,
    score: vacancy.score ?? undefined,
    gaps: vacancy.gaps,
    cover_letter: vacancy.coverLetter,
    reason: vacancy.reason,
    created_at: vacancy.createdAt.toISOString(),
    updated_at: vacancy.updatedAt.toISOString(),
    source: vacancy.source,
  };
}
