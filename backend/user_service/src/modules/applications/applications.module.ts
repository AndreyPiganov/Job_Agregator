import { Module } from '@nestjs/common';
import { ApplicationsController } from './applications.controller';
import { ApplicationIntegrations } from './clients/application-integrations';
import { ApplicationRepository } from './repositories/application.repository';
import { ApplicationService } from './services/application.service';
import { ApplicationWorker } from './services/application.worker';
import { ApplicationMailService } from './services/application-mail.service';

@Module({
  controllers: [ApplicationsController],
  providers: [
    ApplicationRepository,
    ApplicationIntegrations,
    ApplicationService,
    ApplicationWorker,
    ApplicationMailService,
  ],
})
export class ApplicationsModule {}
