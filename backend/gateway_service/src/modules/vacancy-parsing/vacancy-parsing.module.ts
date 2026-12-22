import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { VacancyParsingController } from './vacancy-parsing.controller';
import { VacancyParsingService } from './services/vacancy-parsing.service';

@Module({
  imports: [ConfigModule],
  controllers: [VacancyParsingController],
  providers: [VacancyParsingService],
})
export class VacancyParsingModule {}
