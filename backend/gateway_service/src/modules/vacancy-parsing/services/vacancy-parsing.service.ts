import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserServiceClient } from '../clients/user-service.client';
import { VacancyService } from '../../vacancy/vacancy.service';
import { CreateVacancyDto } from '../../vacancy/dto/create-vacancy.dto';
import { ParsingTask } from '../tasks/parsing-task.entity';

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
    private readonly userServiceClient: UserServiceClient,
    private readonly vacancyService: VacancyService,
  ) {}

  async parseVacanciesAsync(task: ParsingTask): Promise<void> {
    try {
      // Get storage_state from user_service
      const session = await this.userServiceClient.getHhSession(task.userId);
      
      if (!session.connected || !session.storage_state) {
        throw new Error('HH.ru not connected');
      }

      const browserUrl = this.config.get<string>('HH_BROWSER_URL');
      const browserToken = this.config.get<string>('HH_BROWSER_TOKEN');

      if (!browserUrl || !browserToken) {
        throw new Error('HH browser service not configured');
      }

      const response = await fetch(`${browserUrl}/vacancies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${browserToken}`,
        },
        body: JSON.stringify({
          storage_state: session.storage_state,
          query: task.query ?? '',
          area: task.area ?? '',
        }),
      });

      if (!response.ok) {
        throw new Error(`HH browser service error: ${response.status}`);
      }

      const data: unknown = await response.json();
      let vacancies: ParsedVacancy[] = [];
      
      if (typeof data === 'object' && data !== null && 'vacancies' in data) {
        vacancies = (data as { vacancies?: ParsedVacancy[] }).vacancies ?? [];
      }

      // Save vacancies via VacancyService (upsert handles duplicates by link)
      const createDtos: CreateVacancyDto[] = vacancies.map((v) => ({
        title: v.title,
        description: v.description,
        company_name: v.company_name,
        city: v.city ?? '',
        link: v.link,
        salary_from: v.salary_from,
        salary_to: v.salary_to,
        currency: v.currency,
      }));

      const created = await this.vacancyService.createBatch(createDtos);

      // Store results in task (will be updated by caller)
      (task as any).createdVacancies = created.length;
      (task as any).skippedVacancies = vacancies.length - created.length;
    } catch (error) {
      throw new Error(`Parsing failed: ${(error as Error).message}`);
    }
  }

  async parseVacanciesSync(userId: string, query?: string, area?: string): Promise<{ created: number; skipped: number }> {
    // Get storage_state from user_service
    const session = await this.userServiceClient.getHhSession(userId);
    
    if (!session.connected || !session.storage_state) {
      throw new HttpException('HH.ru not connected', HttpStatus.BAD_REQUEST);
    }

    const browserUrl = this.config.get<string>('HH_BROWSER_URL');
    const browserToken = this.config.get<string>('HH_BROWSER_TOKEN');

    if (!browserUrl || !browserToken) {
      throw new HttpException('HH browser service not configured', HttpStatus.SERVICE_UNAVAILABLE);
    }

    const response = await fetch(`${browserUrl}/vacancies`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${browserToken}`,
      },
      body: JSON.stringify({
        storage_state: session.storage_state,
        query: query ?? '',
        area: area ?? '',
      }),
    });

    if (!response.ok) {
      throw new HttpException(
        `HH browser service error: ${response.status}`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const data: unknown = await response.json();
    let vacancies: ParsedVacancy[] = [];
    
    if (typeof data === 'object' && data !== null && 'vacancies' in data) {
      vacancies = (data as { vacancies?: ParsedVacancy[] }).vacancies ?? [];
    }

    // Save vacancies via VacancyService (upsert handles duplicates by link)
    const createDtos: CreateVacancyDto[] = vacancies.map((v) => ({
      title: v.title,
      description: v.description,
      company_name: v.company_name,
      city: v.city ?? '',
      link: v.link,
      salary_from: v.salary_from,
      salary_to: v.salary_to,
      currency: v.currency,
    }));

    const created = await this.vacancyService.createBatch(createDtos);

    return {
      created: created.length,
      skipped: vacancies.length - created.length,
    };
  }
}
