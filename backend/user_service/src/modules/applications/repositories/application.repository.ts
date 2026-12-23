import { detailInclude, experienceMonths, writeDetails } from '../../resume/utils/resume-details';
import { importResume } from '../../resume/utils/import-resume';
import { Injectable } from '@nestjs/common';
import { isPrismaKnownRequestError } from '../../../common/database/prisma-error';
import { PrismaService } from '../../../common/database/prisma.service';
import type { ApplicationSettings, ApplicationVacancy, Prisma } from '../../../generated/prisma/client';
import type { HhResume } from '../clients/application-integrations';
import { dispatchFingerprint, editable, filterReason, moscowDayStart } from '../utils/application-policy';

@Injectable()
export class ApplicationRepository {
  constructor(private readonly db: PrismaService) {}

  settings(userId: string) {
    return this.db.applicationSettings.upsert({ where: { userId }, create: { userId }, update: {} });
  }

  updateSettings(userId: string, data: Prisma.ApplicationSettingsUpdateInput) {
    return this.db.applicationSettings.update({ where: { userId }, data });
  }

  pauseForSession(userId: string, session: string) {
    return this.db.applicationSettings.updateMany({
      where: { userId, hhSession: session },
      data: { mode: 'draft', hhSession: null, hhResumeId: null, hhResumeIds: [] },
    });
  }

  // --- Habr Карьера: сохранение и чтение сессии браузера ---

  saveHabrSession(userId: string, session: string) {
    return this.db.applicationSettings.update({
      where: { userId },
      data: { habrSession: session },
    });
  }

  getHabrSession(userId: string) {
    return this.db.applicationSettings.findUnique({
      where: { userId },
      select: { habrSession: true },
    });
  }

  clearHabrSession(userId: string) {
    return this.db.applicationSettings.update({
      where: { userId },
      data: { habrSession: null },
    });
  }

  list(userId: string) {
    return this.db.applicationVacancy.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 100 });
  }

  get(userId: string, id: string) {
    return this.db.applicationVacancy.findFirst({ where: { id, userId } });
  }

  async save(
    userId: string,
    hhId: string,
    input: Pick<ApplicationVacancy, 'url' | 'title' | 'description' | 'salaryMax' | 'workFormat' | 'source'>,
  ) {
    // Native upsert deduplicates concurrent import. Only editable rows can be enriched.
    const row = await this.db.applicationVacancy.upsert({
      where: { userId_hhId: { userId, hhId } },
      create: { userId, hhId, ...input },
      update: {},
    });
    if (input.source === 'manual') {
      await this.transition(userId, row.id, editable, {
        ...input,
        state: 'new',
        score: null,
        gaps: [],
        reason: '',
      });
    }
    return this.db.applicationVacancy.findFirstOrThrow({ where: { userId, id: row.id } });
  }

  async transition(
    userId: string,
    id: string,
    states: string[],
    data: Prisma.ApplicationVacancyUpdateManyMutationInput,
  ) {
    const result = await this.db.applicationVacancy.updateMany({ where: { userId, id, state: { in: states } }, data });
    return result.count === 1;
  }

  resume(userId: string, id: string, db: Pick<Prisma.TransactionClient, 'resume'> = this.db) {
    return db.resume.findFirst({
      where: { id, userId, source: 'manual' },
      select: {
        id: true,
        title: true,
        about: true,
        totalExperienceMonths: true,
        structured: true,
        educationText: true,
        ...detailInclude,
        workExperiences: {
          orderBy: { workExperienceId: 'asc' },
          select: { workExperience: { select: { position: true, description: true, startedAt: true, endedAt: true } } },
        },
        skills: { orderBy: { skillId: 'asc' }, select: { skill: { select: { name: true } } } },
      },
    });
  }

  listHhResumes(userId: string, ids: string[]) {
    return this.db.resume.findMany({
      where: { userId, source: 'hh', hhResumeId: { in: ids } },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      select: {
        ...detailInclude,
        structured: true,
        educationText: true,
        id: true,
        title: true,
        about: true,
        viewsCount: true,
        invitationsCount: true,
        hhResumeId: true,
      },
    });
  }

  async syncHhResumes(userId: string, session: string, resumes: HhResume[]) {
    // Network I/O is finished. Lock only for the short atomic DB update.
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT user_id FROM "user".application_settings WHERE user_id = ${userId}::uuid FOR UPDATE`;
      const current = await tx.applicationSettings.findUnique({ where: { userId } });
      if (!current || current.hhSession !== session) return false;

      const ids = resumes.map((resume) => resume.id);
      const existing = await tx.resume.findMany({
        where: {
          userId,
          source: 'hh',
          hhResumeId: { in: ids },
          OR: [{ about: { startsWith: 'Опыт работы\n' } }, { companies: { some: {} } }],
        },
        select: { hhResumeId: true },
      });
      const withExperience = new Set(existing.map((record) => record.hhResumeId));
      for (const resume of resumes) {
        // A partial response must not replace a previously imported employment history.
        const { about, details } = importResume(resume.description);
        const totalExperienceMonths = experienceMonths(details);
        const replaceText = resume.hasDetails && (!withExperience.has(resume.id) || details.companies.length > 0);
        const fields = {
          hhResumeUrl: resume.url,
          visibility: 'PRIVATE' as const,
          viewsCount: resume.views ?? undefined,
          invitationsCount: resume.invitations ?? undefined,
        };
        await tx.resume.upsert({
          where: { userId_hhResumeId: { userId, hhResumeId: resume.id } },
          create: {
            ...fields,
            userId,
            source: 'hh',
            hhResumeId: resume.id,
            title: resume.title ?? 'Резюме HH ' + resume.id,
            about,
            totalExperienceMonths,
            ...writeDetails(details),
          },
          update: {
            ...fields,
            title: resume.title ?? undefined,
            ...(replaceText && { about, totalExperienceMonths, ...writeDetails(details, true) }),
          },
        });
      }
      const removed = Boolean(current.hhResumeId && !ids.includes(current.hhResumeId));
      await tx.applicationSettings.update({
        where: { userId },
        data: {
          hhResumeIds: ids,
          ...(removed ? { hhResumeId: null, mode: 'draft' } : {}),
        },
      });
      if (removed) {
        await tx.applicationVacancy.updateMany({
          where: { userId, state: { in: ['approved', 'queued'] } },
          data: { state: 'review', reason: 'Выбранное резюме HH больше недоступно. Проверь отклик.', notifiedAt: null },
        });
      }
      return true;
    });
  }

  pending(states: string[], take: number) {
    return this.db.applicationVacancy.findMany({
      where: { state: { in: states } },
      orderBy: { updatedAt: 'asc' },
      take,
    });
  }

  async claimDelivery(row: ApplicationVacancy): Promise<ApplicationSettings | null> {
    return this.db.$transaction(async (tx) => {
      // Serializes claims and connection/settings changes for this tenant.
      await tx.$queryRaw`SELECT user_id FROM "user".application_settings WHERE user_id = ${row.userId}::uuid FOR UPDATE`;
      const settings = await tx.applicationSettings.findUnique({ where: { userId: row.userId } });
      if (!settings) return null;
      const current = await tx.applicationVacancy.findFirst({ where: { id: row.id, userId: row.userId } });
      if (!current || current.state !== row.state) return null;
      const automatic = current.state === 'queued';
      let reason =
        settings.mode === 'draft'
          ? 'Отправка приостановлена в настройках.'
          : !settings.hhSession || !settings.hhResumeId
            ? 'Нужно подключить HH и выбрать резюме.'
            : automatic &&
                (settings.mode !== 'auto' ||
                  (current.score ?? 0) < settings.minimumMatch ||
                  Boolean(filterReason(settings, current)))
              ? 'Условия автоотклика изменились.'
              : '';
      if (!reason && automatic) {
        const resume = settings.resumeId ? await this.resume(row.userId, settings.resumeId, tx) : null;
        if (!resume || current.dispatchFingerprint !== dispatchFingerprint(resume, settings.hhResumeId)) {
          reason = 'Резюме изменилось. Проверь письмо или запусти анализ повторно.';
        }
      }
      if (reason) {
        await tx.applicationVacancy.updateMany({
          where: { id: row.id, state: current.state },
          data: { state: 'review', reason, notifiedAt: null },
        });
        return null;
      }

      const now = new Date();
      const deliveries = await tx.applicationVacancy.count({
        where: { userId: row.userId, OR: [{ dispatchAt: { gte: moscowDayStart(now) } }, { state: 'sending' }] },
      });
      if (deliveries >= settings.dailyLimit) {
        await tx.applicationVacancy.updateMany({
          where: { id: row.id, state: current.state },
          data: { state: 'review', reason: 'Лимит отправок на сегодня исчерпан.', notifiedAt: null },
        });
        return null;
      }
      if (await tx.applicationVacancy.count({ where: { userId: row.userId, state: 'sending' } })) return null;
      const changed = await tx.applicationVacancy.updateMany({
        where: { userId: row.userId, id: row.id, state: current.state },
        data: { state: 'sending', dispatchAt: now, notifiedAt: null },
      });
      return changed.count === 1 ? settings : null;
    });
  }

  recover() {
    const stale = new Date(Date.now() - 10 * 60_000);
    return this.db.$transaction([
      this.db.applicationVacancy.updateMany({
        where: { state: 'sending', updatedAt: { lt: stale } },
        data: { state: 'unknown', reason: 'Проверь отклик на HH вручную. Повторная отправка остановлена.' },
      }),
      this.db.applicationVacancy.updateMany({
        where: { state: 'analyzing', updatedAt: { lt: stale } },
        data: { state: 'review', reason: 'Анализ прервался, запусти его повторно.' },
      }),
    ]);
  }

  findHhCode(hash: string) {
    return this.db.applicationSettings.findFirst({ where: { hhCodeHash: hash, hhCodeExpires: { gt: new Date() } } });
  }

  async finishHh(userId: string, hash: string, session: string, resumeIds: string[]) {
    return this.db.$transaction(async (tx) => {
      const result = await tx.applicationSettings.updateMany({
        where: { userId, hhCodeHash: hash, hhCodeExpires: { gt: new Date() } },
        data: {
          hhSession: session,
          hhResumeIds: resumeIds,
          hhResumeId: resumeIds.length === 1 ? resumeIds[0] : null,
          hhCodeHash: null,
          hhCodeExpires: null,
          mode: 'draft',
        },
      });
      if (result.count !== 1) return false;
      await tx.applicationVacancy.updateMany({
        where: { userId, state: { in: ['approved', 'queued'] } },
        data: { state: 'review', reason: 'HH переподключён. Подтверди отправку заново.', notifiedAt: null },
      });
      return true;
    });
  }

  async finishTelegram(hash: string, chatId: string) {
    try {
      const result = await this.db.applicationSettings.updateMany({
        where: { telegramCodeHash: hash, telegramCodeExpires: { gt: new Date() } },
        data: { telegramChatId: chatId, telegramCodeHash: null, telegramCodeExpires: null },
      });
      return result.count === 1;
    } catch (error) {
      // The chat may already be linked to another account, including concurrent pairings.
      if (isPrismaKnownRequestError(error) && error.code === 'P2002') return false;
      throw error;
    }
  }

  notifications() {
    return this.db.applicationVacancy.findMany({
      where: {
        notifiedAt: null,
        OR: [{ notifyAfter: null }, { notifyAfter: { lte: new Date() } }],
        state: { in: ['applied', 'unknown', 'failed', 'review', 'draft'] },
        user: { applicationSettings: { telegramChatId: { not: null } } },
      },
      include: { user: { include: { applicationSettings: true } } },
      orderBy: { updatedAt: 'asc' },
      take: 10,
    });
  }

  deferNotification(id: string, updatedAt: Date) {
    return this.db.applicationVacancy.updateMany({
      where: { id, updatedAt, notifiedAt: null },
      data: { notifyAfter: new Date(Date.now() + 5 * 60_000), updatedAt },
    });
  }

  markNotified(id: string, updatedAt: Date) {
    return this.db.applicationVacancy.updateMany({
      where: { id, updatedAt },
      data: { notifiedAt: new Date(), notifyAfter: null, updatedAt },
    });
  }
}
