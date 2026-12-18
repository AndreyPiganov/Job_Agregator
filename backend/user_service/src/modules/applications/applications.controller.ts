import { Controller } from '@nestjs/common';
import {
  ApplicationServiceControllerMethods,
  type GetWorkspaceRequest,
  type DraftVacancyRequest,
  type CreateConnectionCodeRequest,
  type FinishHhConnectionRequest,
  type ReviewVacancyRequest,
  type SaveVacancyRequest,
  type UpdateSettingsRequest,
  type QueueVacancyRequest,
  type DisconnectRequest,
  type StartHhConnectionRequest,
  type VerifyHhConnectionRequest,
  type ResyncHhRequest,
  type GetHhSessionRequest,
  type GetHhSessionResponse,
  type StartHabrConnectionRequest,
  type VerifyHabrConnectionRequest,
} from '../../generated/user/v1/applications';
import { ApplicationService } from './services/application.service';

@Controller()
@ApplicationServiceControllerMethods()
export class ApplicationsController {
  constructor(private readonly applications: ApplicationService) {}

  async getWorkspace(data: GetWorkspaceRequest) {
    return { workspace: await this.applications.workspace(data.user_id) };
  }
  async updateSettings(data: UpdateSettingsRequest) {
    return { workspace: await this.applications.settings(data) };
  }
  async saveVacancy(data: SaveVacancyRequest) {
    return { vacancy: await this.applications.save(data.user_id, data.vacancy) };
  }
  async draftVacancy(data: DraftVacancyRequest) {
    return { vacancy: await this.applications.draft(data.user_id, data.id) };
  }
  async reviewVacancy(data: ReviewVacancyRequest) {
    return { vacancy: await this.applications.review(data.user_id, data.id, data.cover_letter, false) };
  }
  async queueVacancy(data: QueueVacancyRequest) {
    return { vacancy: await this.applications.review(data.user_id, data.id, data.cover_letter, true) };
  }
  async createConnectionCode(data: CreateConnectionCodeRequest) {
    return { code: await this.applications.code(data.user_id, data.provider) };
  }
  async finishHhConnection(data: FinishHhConnectionRequest) {
    return { connections: await this.applications.connectHh(data.code, data.storage_state) };
  }
  async disconnect(data: DisconnectRequest) {
    return { connections: await this.applications.disconnect(data.user_id, data.provider) };
  }
  async startHhConnection(data: StartHhConnectionRequest) {
    return { connect_id: await this.applications.startHhConnection(data.user_id, data.identifier) };
  }
  async verifyHhConnection(data: VerifyHhConnectionRequest) {
    return { connections: await this.applications.verifyHhConnection(data.connect_id, data.code, data.user_id) };
  }
  async resyncHh(data: ResyncHhRequest) {
    return { connections: await this.applications.resyncHh(data.user_id) };
  }
  async getHhSession(data: GetHhSessionRequest): Promise<GetHhSessionResponse> {
    return this.applications.getHhSession(data.user_id);
  }

  // --- Habr Карьера: привязка по email + пароль ---

  async startHabrConnection(data: StartHabrConnectionRequest) {
    return { connect_id: await this.applications.startHabrConnection(data.user_id) };
  }

  async verifyHabrConnection(data: VerifyHabrConnectionRequest) {
    return { connections: await this.applications.verifyHabrConnection(data.connect_id, data.email, data.password, data.user_id) };
  }
}
