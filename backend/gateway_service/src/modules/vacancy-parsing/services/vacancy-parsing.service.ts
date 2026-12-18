import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { VacancyService } from '../../vacancy/vacancy.service';
import { CreateVacancyDto } from '../../vacancy/dto/create-vacancy.dto';

type Progress = { pages: number; createdVacancies: number; skippedVacancies: number };
type Listener = (progress: Progress) => void;

export interface ParsedVacancy {
  id: string;
  link: string;
  title: string;
  company_name: string;
  city: string;
  description: string;
  salary_from?: number;
  salary_to?: number;
  currency?: string;
}

@Injectable()
export class VacancyParsingService {
  constructor(
    private readonly config: ConfigService,
    private readonly vacancyService: VacancyService,
  ) {}

  private readonly logger = new Logger(VacancyParsingService.name);
  private active?: { key: string; promise: Promise<Progress>; listeners: Set<Listener>; progress: Progress };

  get busy() { return !!this.active; }

  async run(query = '', area = '', report?: Listener): Promise<Progress> {
    const key = JSON.stringify([query, area]);
    if (this.active && this.active.key !== key) throw new ConflictException('Уже идёт другой поиск вакансий');
    if (!this.active) {
      const listeners = new Set<Listener>();
      const progress = { pages: 0, createdVacancies: 0, skippedVacancies: 0 };
      const promise = this.collect(query, area, progress, listeners).finally(() => { this.active = undefined; });
      this.active = { key, promise, listeners, progress };
    }
    if (report) {
      this.active.listeners.add(report);
      report(this.active.progress);
    }
    return this.active.promise;
  }

  private async collect(query: string, area: string, progress: Progress, listeners: Set<Listener>) {
    const browserUrl = this.config.getOrThrow<string>('HH_BROWSER_URL');
    const token = this.config.getOrThrow<string>('HH_BROWSER_TOKEN');
    if (!token) throw new Error('HH browser service not configured');

    const seen = new Set<string>();
    for (let page = 0; ; page++) {
      const response = await fetch(new URL('/vacancies', browserUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ public_search: true, query, area, page, per_page: 20 }),
        signal: AbortSignal.timeout(600_000),
      });
      if (!response.ok) throw new Error('HH browser service error: ' + response.status);
      const data = await response.json() as { vacancies: ParsedVacancy[]; hasNext: boolean; cardCount: number };
      if (!Array.isArray(data.vacancies) || typeof data.hasNext !== 'boolean') throw new Error('Invalid HH page');
      if (!data.cardCount && data.hasNext) throw new Error('Не удалось прочитать страницу HH');

      const unique = this.normalize(data.vacancies);
      for (const link of seen) unique.delete(link);
      if (data.vacancies.length && !unique.size && data.vacancies.every(v => seen.has(v.link))) {
        throw new Error('HH повторил страницу выдачи');
      }
      const saved = unique.size ? await this.vacancyService.createBatch([...unique.values()]) : [];
      for (const link of unique.keys()) seen.add(link);
      progress.pages++;
      progress.createdVacancies += saved.length;
      progress.skippedVacancies += data.cardCount - saved.length;
      this.logger.log('HH import: ' + JSON.stringify(progress));
      listeners.forEach(listener => listener(progress));
      if (!data.hasNext) return progress;
      await new Promise(resolve => setTimeout(resolve, 5000));
    }
  }

  private normalize(vacancies: ParsedVacancy[]) {
    const unique = new Map<string, CreateVacancyDto>();
    for (const v of vacancies) {
      if (!v.title?.trim() || !v.company_name?.trim() || !v.description?.trim()) continue;
      if (!/^https:\/\/hh\.ru\/vacancy\/[0-9]+$/.test(v.link)) continue;
      const dto: CreateVacancyDto = {
        title: v.title.trim().slice(0, 200),
        company_name: v.company_name.trim().slice(0, 200),
        city: (v.city ?? '').trim().slice(0, 100),
        description: v.description.trim().slice(0, 10000),
        link: v.link,
      };
      const { salary_from: from, salary_to: to, currency } = v;
      if (currency && /^[A-Z]{3}$/.test(currency) && (from != null || to != null) &&
          (from == null || from >= 0) && (to == null || to >= 0) &&
          (from == null || to == null || from <= to)) {
        dto.currency = currency;
        dto.salary_from = from ?? undefined;
        dto.salary_to = to ?? undefined;
      }
      unique.set(dto.link, dto);
    }
    if (vacancies.length && !unique.size) throw new Error('Нет вакансий с полным описанием');
    return unique;
  }
}
