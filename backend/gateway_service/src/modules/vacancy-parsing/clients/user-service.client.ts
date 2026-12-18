import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientGrpc } from '@nestjs/microservices';
import { AsyncUnaryGrpcClient, createUnaryGrpcClientProxy } from '../../../common/grpc/unary-grpc-client.proxy';
import { GrpcErrorMapper } from '../../../common/mappers/grpc-error.mapper';
import { APPLICATION_SERVICE_NAME, ApplicationServiceClient } from '../../../generated/user/v1/applications';

@Injectable()
export class UserServiceClient implements OnModuleInit {
  rpc!: AsyncUnaryGrpcClient<ApplicationServiceClient>;

  constructor(
    @Inject(APPLICATION_SERVICE_NAME) private readonly client: ClientGrpc,
    private readonly config: ConfigService,
    private readonly errors: GrpcErrorMapper,
  ) {}

  onModuleInit() {
    const service = this.client.getService<ApplicationServiceClient>(APPLICATION_SERVICE_NAME);
    this.rpc = createUnaryGrpcClientProxy(service, {
      service: 'user service',
      timeoutMs: this.config.getOrThrow<number>('grpc.user.timeoutMs'),
      errors: this.errors,
    });
  }

  async getHhSession(userId: string): Promise<{ storage_state: string; connected: boolean }> {
    const response = await this.rpc.getHhSession({ user_id: userId });
    return {
      storage_state: response.storage_state ?? '',
      connected: response.connected ?? false,
    };
  }

  // TODO: Implement via gRPC or database query
  // For now, return empty array as placeholder
  async getUsersWithHhConnected(): Promise<string[]> {
    return [];
  }
}
