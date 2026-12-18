import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ClientsModule, GrpcOptions, Transport } from '@nestjs/microservices';
import { ScheduleModule } from '@nestjs/schedule';
import { grpcPackageDefinition } from '../../common/grpc/contracts';
import { JOBAGGREGATOR_USER_V1_PACKAGE_NAME } from '../../generated/user/v1/user';
import { VacancyParsingController } from './vacancy-parsing.controller';
import { VacancyParsingService } from './services/vacancy-parsing.service';
import { UserServiceClient } from './clients/user-service.client';
import { ParsingTaskService } from './tasks/parsing-task.service';
import { ParsingSchedulerService } from './tasks/parsing-scheduler.service';

@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    ClientsModule.registerAsync([
      {
        imports: [ConfigModule],
        inject: [ConfigService],
        name: JOBAGGREGATOR_USER_V1_PACKAGE_NAME,
        useFactory: (config: ConfigService): GrpcOptions => ({
          transport: Transport.GRPC,
          options: {
            package: JOBAGGREGATOR_USER_V1_PACKAGE_NAME,
            packageDefinition: grpcPackageDefinition,
            url: config.getOrThrow<string>('grpc.user.url'),
          },
        }),
      },
    ]),
  ],
  controllers: [VacancyParsingController],
  providers: [
    VacancyParsingService,
    UserServiceClient,
    ParsingTaskService,
    ParsingSchedulerService,
  ],
  exports: [VacancyParsingService, ParsingTaskService],
})
export class VacancyParsingModule {}
