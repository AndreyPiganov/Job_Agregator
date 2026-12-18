import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { VacancyParsingService } from '../services/vacancy-parsing.service';

@Injectable()
export class ParsingSchedulerService {
  private readonly logger = new Logger(ParsingSchedulerService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly parsing: VacancyParsingService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'hh-public-search' })
  async handleCron(): Promise<void> {
    if (this.config.get('HH_PARSING_HOURLY') !== 'true') return;
    if (this.parsing.busy) {
      this.logger.log('Previous HH import is still running');
      return;
    }
    try {
      this.logger.log('Starting hourly HH import');
      const result = await this.parsing.run();
      this.logger.log('Hourly HH import finished: ' + JSON.stringify(result));
    } catch (error) {
      this.logger.error('HH import failed: ' + (error as Error).message);
    }
  }
}
