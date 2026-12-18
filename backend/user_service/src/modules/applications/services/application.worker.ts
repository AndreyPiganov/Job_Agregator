import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import type { ApplicationVacancy } from '../../../generated/prisma/client';
import { ApplicationIntegrations } from '../clients/application-integrations';
import { ApplicationRepository } from '../repositories/application.repository';
import { dispatchFingerprint, filterReason, hashCode, hasResumeExperience, openSession, resumeFacts } from '../utils/application-policy';
import { ApplicationMailService } from './application-mail.service';

type TelegramUpdate = {
  update_id: number;
  message?: { text?: string; chat?: { id: number; type: string }; from?: { id: number } };
};

@Injectable()
export class ApplicationWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ApplicationWorker.name);
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private active?: Promise<void>;
  private telegramOffset?: number;

  constructor(
    private readonly repo: ApplicationRepository,
    private readonly integrations: ApplicationIntegrations,
    private readonly mail: ApplicationMailService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.APPLICATION_WORKER_ENABLED !== 'false') this.schedule();
  }

  async onApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.active;
  }

  private schedule() {
    this.timer = setTimeout(() => {
      this.active = this.tick()
        .catch(() => this.logger.warn('Application worker tick failed'))
        .finally(() => {
          if (!this.stopped) this.schedule();
        });
    }, 5_000);
    this.timer.unref();
  }

  private async tick() {
    await this.repo.recover();
    await Promise.all([
      this.analyzePending().catch(() => this.logger.warn('Application analysis failed')),
      this.deliverNext().catch(() => this.logger.warn('Application delivery failed')),
      this.notify().catch(() => this.logger.warn('Application notifications failed')),
      this.telegram().catch(() => this.logger.warn('Application Telegram update failed')),
      this.mail.poll().catch(() => this.logger.warn('Application mail poll failed')),
    ]);
  }

  private async analyzePending() {
    for (const vacancy of await this.repo.pending(['new'], 3)) {
      if (this.stopped) break;
      if (await this.repo.transition(vacancy.userId, vacancy.id, ['new'], { state: 'analyzing' })) {
        await this.analyze(vacancy);
      }
    }
  }

  private async analyze(vacancy: ApplicationVacancy) {
    const move = (state: string, reason: string) =>
      this.repo.transition(vacancy.userId, vacancy.id, ['analyzing'], { state, reason, notifiedAt: null });
    try {
      const settings = await this.repo.settings(vacancy.userId);
      const filter = filterReason(settings, vacancy);
      if (filter) return await move('review', filter);
      const resume = settings.resumeId ? await this.repo.resume(vacancy.userId, settings.resumeId) : null;
      if (!resume || !hasResumeExperience(resume)) {
        return await move('review', 'Выбери резюме с описанием опыта и запусти анализ снова.');
      }
      if (!this.integrations.modelConfigured)
        return await move('review', 'Модель не настроена. Письмо можно написать вручную.');

      const draft = await this.integrations.draft(resumeFacts(resume), vacancy);
      const review = draft.needs_review || draft.gaps.length > 0;
      const auto =
        !review &&
        settings.mode === 'auto' &&
        Boolean(settings.hhSession && settings.hhResumeId) &&
        this.integrations.liveEnabled &&
        draft.score >= settings.minimumMatch;
      return await this.repo.transition(vacancy.userId, vacancy.id, ['analyzing'], {
        state: auto ? 'queued' : review ? 'review' : 'draft',
        reason: review ? 'Проверь требования и письмо перед отправкой.' : '',
        score: draft.score,
        gaps: draft.gaps,
        coverLetter: draft.cover_letter,
        dispatchFingerprint: auto ? dispatchFingerprint(resume, settings.hhResumeId) : null,
        notifiedAt: null,
      });
    } catch {
      return await move('review', 'Не удалось подготовить черновик. Повтори анализ или напиши письмо вручную.');
    }
  }

  private async deliverNext() {
    if (!this.integrations.liveEnabled || this.stopped) return;
    for (const vacancy of await this.repo.pending(['approved', 'queued'], 25)) {
      const settings = await this.repo.claimDelivery(vacancy);
      if (!settings?.hhSession || !settings.hhResumeId) continue;

      let state: string;
      let reason: string;
      let pause = false;
      try {
        const session = openSession(vacancy.userId, settings.hhSession);
        ({ state, reason, pause = false } = await this.integrations.deliver(vacancy, settings.hhResumeId, session));
      } catch {
        state = 'failed';
        reason = 'Не удалось открыть сессию HH. Переподключи аккаунт.';
        pause = true;
      }
      if (pause) await this.repo.pauseForSession(vacancy.userId, settings.hhSession);
      await this.repo.transition(vacancy.userId, vacancy.id, ['sending'], { state, reason, notifiedAt: null });
      return;
    }
  }

  private async telegram() {
    if (!process.env.APPLICATION_TELEGRAM_TOKEN) return;
    const updates = await this.integrations.telegram<TelegramUpdate[]>('getUpdates', {
      offset: this.telegramOffset,
      allowed_updates: ['message'],
      limit: 25,
      timeout: 0,
    });
    for (const update of updates ?? []) {
      const msg = update.message;
      const code = /^\/start ([\w-]{32})$/.exec(msg?.text ?? '')?.[1];
      if (code && msg?.chat?.type === 'private' && msg.from?.id === msg.chat.id) {
        const chat = String(msg.chat.id);
        if (await this.repo.finishTelegram(hashCode(code), chat)) {
          await this.integrations.telegram('sendMessage', { chat_id: chat, text: 'Job Aggregator подключён.' });
        }
      }
      this.telegramOffset = update.update_id + 1;
    }
  }

  private async notify() {
    if (!process.env.APPLICATION_TELEGRAM_TOKEN) return;
    for (const row of await this.repo.notifications()) {
      const settings = row.user.applicationSettings;
      if (!settings?.telegramChatId) continue;
      const event = row.state === 'applied' || row.state === 'draft' ? row.state : 'attention';
      if (settings.telegramDisabledEvents.includes(event)) {
        await this.repo.markNotified(row.id, row.updatedAt);
        continue;
      }
      const names: Record<string, string> = {
        applied: 'Отклик отправлен',
        draft: 'Готов черновик',
        review: 'Нужна проверка',
        failed: 'Ошибка отправки',
        unknown: 'Исход отправки неизвестен',
      };
      try {
        await this.integrations.telegram('sendMessage', {
          chat_id: settings.telegramChatId,
          text: [names[row.state], row.title, row.reason, row.url].filter(Boolean).join('\n'),
          link_preview_options: { is_disabled: true },
        });
      } catch {
        this.logger.warn('Telegram notification deferred');
        await this.repo.deferNotification(row.id, row.updatedAt);
        continue;
      }
      await this.repo.markNotified(row.id, row.updatedAt);
    }
  }
}
