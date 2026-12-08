import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientGrpc } from '@nestjs/microservices';
import { AsyncUnaryGrpcClient, createUnaryGrpcClientProxy } from '../../../common/grpc/unary-grpc-client.proxy';
import { GrpcErrorMapper } from '../../../common/mappers/grpc-error.mapper';
import { APPLICATION_SERVICE_NAME, ApplicationServiceClient } from '../../../generated/user/v1/applications';
import { JOBAGGREGATOR_USER_V1_PACKAGE_NAME } from '../../../generated/user/v1/user';

@Injectable()
export class GatewayApplicationsService implements OnModuleInit {
  rpc!: AsyncUnaryGrpcClient<ApplicationServiceClient>;
  pairing!: AsyncUnaryGrpcClient<ApplicationServiceClient>;

  constructor(
    @Inject(JOBAGGREGATOR_USER_V1_PACKAGE_NAME) private readonly client: ClientGrpc,
    private readonly config: ConfigService,
    private readonly errors: GrpcErrorMapper,
  ) {}

  onModuleInit() {
    const client = this.client.getService<ApplicationServiceClient>(APPLICATION_SERVICE_NAME);
    this.rpc = createUnaryGrpcClientProxy(client, {
      service: 'user service',
      timeoutMs: this.config.getOrThrow<number>('grpc.user.timeoutMs'),
      errors: this.errors,
    });
    this.pairing = createUnaryGrpcClientProxy(client, {
      service: 'user service',
      timeoutMs: 27_000,
      errors: this.errors,
    });
  }
}
