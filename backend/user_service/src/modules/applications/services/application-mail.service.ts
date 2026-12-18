import { Injectable, Logger } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { ApplicationIntegrations } from '../clients/application-integrations';
import { ApplicationRepository } from '../repositories/application.repository';
import { hhVacancyUrl } from '../utils/application-policy';
import { ApplicationService } from './application.service';

@Injectable()
export class ApplicationMailService {
  private readonly logger = new Logger(ApplicationMailService.name);
  private nextPoll = 0;

  constructor(
    private readonly applications: ApplicationService,
    private readonly repo: ApplicationRepository,
    private readonly integrations: ApplicationIntegrations,
  ) {}

  async poll() {
    const {
      APPLICATION_IMAP_HOST: host,
      APPLICATION_IMAP_USER: user,
      APPLICATION_IMAP_PASSWORD: pass,
      APPLICATION_IMAP_OWNER: owner,
      APPLICATION_IMAP_FOLDER: folder,
    } = process.env;
    if (!host || !user || !pass || !owner || !folder || this.nextPoll > Date.now()) return;
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(owner)) return;
    this.nextPoll = Date.now() + 60_000;

    const client = new ImapFlow({
      host,
      port: 993,
      secure: true,
      auth: { user, pass },
      logger: false,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    client.on('error', () => this.logger.warn('Application IMAP connection failed'));
    try {
      await client.connect();
      const lock = await client.getMailboxLock(folder);
      try {
        const messages = await client.search({ seen: false, larger: 0 }, { uid: true });
        for (const uid of (messages || []).slice(0, 20)) {
          const item = await client.fetchOne(uid, { size: true, envelope: true }, { uid: true });
          if (item && item.size && item.size <= 750_000) {
            const message = await client.fetchOne(uid, { source: true }, { uid: true });
            if (message && message.source) await this.importMessage(owner, message.source);
          }
          await client.messageFlagsAdd(uid, ['\\Seen'], { uid: true });
        }
      } finally {
        lock.release();
      }
    } finally {
      client.close();
    }
  }

  private async importMessage(owner: string, source: Buffer) {
    const message = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
    const sender = message.from?.value[0]?.address?.split('@').at(-1)?.toLowerCase();
    if (!sender || !/^(?:[\w-]+\.)*hh\.ru$/.test(sender)) return;

    // This mailbox/folder must be reserved for provider-authenticated HH notifications.
    // Emails only create incomplete leads, never candidates eligible for delivery.
    const subject = message.subject ?? '';
    if (/приглашени[ея]|приглаша[ею]т/i.test(subject)) {
      await this.invitation(owner);
      return;
    }
    const links =
      `${message.text ?? ''}\n${message.html || ''}`.match(/https:\/\/(?:[a-z0-9-]+\.)?hh\.ru\/vacancy\/\d+/gi) ?? [];
    for (const url of new Set(links.slice(0, 100))) {
      if (hhVacancyUrl(url))
        await this.applications.save(
          owner,
          {
            url,
            title: '',
            description: '',
            salary_max_rub: 0,
            work_format: 'unknown',
          },
          'email',
        );
    }
  }

  private async invitation(owner: string) {
    const settings = await this.repo.settings(owner);
    if (!settings.telegramChatId || settings.telegramDisabledEvents.includes('invitation')) return;
    await this.integrations.telegram('sendMessage', {
      chat_id: settings.telegramChatId,
      text: 'В почте HH появилось приглашение. Открой сообщения на hh.ru, чтобы проверить.',
    });
  }
}
