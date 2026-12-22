import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@redis/client';
import { randomUUID } from 'node:crypto';

type Progress = { status: string; pages?: number; queued?: number; skippedVacancies?: number };

@Injectable()
export class VacancyParsingService implements OnModuleDestroy {
  private readonly db;
  private connecting?: Promise<unknown>;

  constructor(config: ConfigService) {
    this.db = createClient({
      url: 'redis://' + config.get('PARSER_REDIS_ADDR', 'localhost:6379'),
      password: config.get<string>('REDIS_PASSWORD'),
      disableOfflineQueue: true,
      socket: { connectTimeout: 2500, reconnectStrategy: false },
    });
    this.db.on('error', () => {
      /* Connection failures are reported by connect(). */
    });
  }

  onModuleDestroy() {
    if (this.db.isOpen) this.db.destroy();
  }

  private async connect() {
    if (!this.db.isReady) {
      this.connecting ??= this.db.connect().finally(() => {
        this.connecting = undefined;
      });
      await this.connecting.catch(() => {
        throw new ServiceUnavailableException('Очередь парсинга недоступна');
      });
    }
  }

  async start(owner: string, query = '', area = '') {
    await this.connect();
    const id = randomUUID();
    const job = JSON.stringify({
      ID: id,
      Query: query,
      Area: area,
      Fresh: true,
      Since: Math.floor(Date.now() / 1000) - 86400,
    });
    const result = await this.db.eval(
      `
      if redis.call('EXISTS','hh:paused') == 1 then return 'paused' end
      if redis.call('EXISTS','hh:heartbeat') == 0 then return 'offline' end
      if not redis.call('SET','hh:manual',ARGV[1],'NX') then return 'busy' end
      redis.call('SET',KEYS[1],ARGV[2],'EX',604800)
      redis.call('SET',KEYS[2],ARGV[3],'EX',604800)
      redis.call('LPUSH',KEYS[3],ARGV[4])
      redis.call('LTRIM',KEYS[3],0,49)
      redis.call('EXPIRE',KEYS[3],604800)
      return 'ok'`,
      {
        keys: ['hh:owner:' + id, 'hh:status:' + id, 'hh:jobs:' + owner],
        arguments: [job, String(owner), JSON.stringify({ status: 'pending' }), id],
      },
    );
    if (result === 'busy') throw new ConflictException('Ручной поиск уже выполняется');
    if (result === 'paused') throw new ServiceUnavailableException('HH приостановил доступ к поиску');
    if (result !== 'ok') throw new ServiceUnavailableException('Парсер недоступен');
    return { taskId: id, status: 'pending' };
  }

  async status(owner: string, id: string) {
    await this.connect();
    const [user, raw, paused, online] = await this.db.mGet([
      'hh:owner:' + id,
      'hh:status:' + id,
      'hh:paused',
      'hh:heartbeat',
    ]);
    if (!raw || user !== String(owner)) throw new NotFoundException('Задача не найдена');
    const progress = JSON.parse(raw) as Progress;
    if (progress.status !== 'completed' && (paused || !online)) {
      throw new ServiceUnavailableException(paused ? 'HH приостановил доступ к поиску' : 'Парсер недоступен');
    }
    const pendingDetails = await this.db.zCard('hh:pending');
    return { taskId: id, ...progress, pendingDetails };
  }

  async list(owner: string) {
    await this.connect();
    const ids = await this.db.lRange('hh:jobs:' + owner, 0, 49);
    if (!ids.length) return { tasks: [] };
    const rows = await this.db.mGet(ids.map((id) => 'hh:status:' + id));
    return { tasks: rows.flatMap((raw, i) => (raw ? [{ taskId: ids[i], ...(JSON.parse(raw) as Progress) }] : [])) };
  }
}
