import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { VacancyModule } from '../vacancy/vacancy.module';
import { VacancyParsingController } from './vacancy-parsing.controller';
import { VacancyParsingService } from './services/vacancy-parsing.service';
import { ParsingTaskService } from './tasks/parsing-task.service';
import { ParsingSchedulerService } from './tasks/parsing-scheduler.service';

@Module({
  imports: [
    ConfigModule,
    VacancyModule,
    ScheduleModule.forRoot(),
  ],
  controllers: [VacancyParsingController],
  providers: [
    VacancyParsingService,
    ParsingTaskService,
    ParsingSchedulerService,
  ],
  exports: [VacancyParsingService, ParsingTaskService],
})
export class VacancyParsingModule {}
