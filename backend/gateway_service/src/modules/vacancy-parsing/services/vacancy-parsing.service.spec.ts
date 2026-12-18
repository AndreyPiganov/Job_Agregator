import { ConfigService } from '@nestjs/config';
import { VacancyService } from '../../vacancy/vacancy.service';
import { ParsingSchedulerService } from '../tasks/parsing-scheduler.service';
import { VacancyParsingService } from './vacancy-parsing.service';

jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: { EVERY_HOUR: '0 0 * * * *' },
}));

describe('Public HH import', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('shares hourly and manual work, saves pages and deduplicates links', async () => {
    jest.useFakeTimers();
    const config = new ConfigService({ HH_BROWSER_URL: 'http://browser', HH_BROWSER_TOKEN: 'test', HH_PARSING_HOURLY: 'true' });
    const createBatch = jest.fn(async rows => rows);
    const service = new VacancyParsingService(config, { createBatch } as unknown as VacancyService);
    const cron = new ParsingSchedulerService(config, service);
    const fetchPage = jest.spyOn(global, 'fetch').mockImplementation(async (_, init) => {
      const { page } = JSON.parse(String(init?.body));
      const ids = page === 0 ? [1, 2] : [2, 3];
      const vacancies = ids.map(id => ({
        title: 'QA', description: 'Testing', company_name: 'Test', link: 'https://hh.ru/vacancy/' + id,
      }));
      return Response.json({ vacancies, hasNext: page === 0, cardCount: ids.length });
    });
    const scheduled = cron.handleCron();
    const manual = service.run();
    await jest.advanceTimersByTimeAsync(5000);
    await scheduled;
    expect(await manual).toEqual({ pages: 2, createdVacancies: 3, skippedVacancies: 1 });
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(createBatch.mock.calls.map(([rows]) => rows.length)).toEqual([2, 1]);
    expect(service.busy).toBe(false);
  });

  it('leaves scheduling disabled when opted out', async () => {
    const service = { run: jest.fn() };
    await new ParsingSchedulerService(new ConfigService({ HH_PARSING_HOURLY: 'false' }), service as unknown as VacancyParsingService).handleCron();
    expect(service.run).not.toHaveBeenCalled();
  });
});
