import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthPrincipal, AuthenticatedRequest } from '../auth/interfaces/auth.interfaces';
import {
  AnalysisResumeDto,
  ApplicationLetterDto,
  ApplicationProviderDto,
  ApplicationSettingsDto,
  ApplicationVacancyDto,
  FinishHhConnectionDto,
  TelegramPreferencesDto,
} from './dto/application.dto';
import { GatewayApplicationsService } from './services/applications.service';

type Request = AuthenticatedRequest<AuthPrincipal>;

@ApiTags('applications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/v1/users/me/applications')
export class ApplicationsController {
  constructor(private readonly applications: GatewayApplicationsService) {}

  @Get()
  @ApiOperation({ summary: 'List current user application settings, vacancies and integration status' })
  async list(@Req() req: Request) {
    return (await this.applications.rpc.getWorkspace({ user_id: req.user.user_id })).workspace;
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update current user filters, resumes and application mode' })
  async settings(@Req() req: Request, @Body() dto: ApplicationSettingsDto) {
    return (
      await this.applications.rpc.updateSettings({
        user_id: req.user.user_id,
        settings: { ...dto, resume_id: dto.resume_id ?? '', hh_resume_id: dto.hh_resume_id ?? '' },
      })
    ).workspace;
  }

  @Put('notifications')
  @ApiOperation({ summary: 'Set Telegram notification preferences for the current user' })
  async notifications(@Req() req: Request, @Body() dto: TelegramPreferencesDto) {
    return (
      await this.applications.rpc.updateSettings({ user_id: req.user.user_id, telegram_preferences: dto })
    ).workspace;
  }

  @Put('resume')
  @ApiOperation({ summary: 'Select an owned resume for vacancy analysis' })
  async selectResume(@Req() req: Request, @Body() dto: AnalysisResumeDto) {
    return (
      await this.applications.rpc.updateSettings({ user_id: req.user.user_id, analysis_resume_id: dto.resume_id })
    ).workspace;
  }

  @Post('vacancies')
  @ApiOperation({ summary: 'Save a vacancy from an HH URL' })
  async add(@Req() req: Request, @Body() dto: ApplicationVacancyDto) {
    return (
      await this.applications.rpc.saveVacancy({
        user_id: req.user.user_id,
        vacancy: {
          url: dto.url,
          title: dto.title ?? '',
          description: dto.description ?? '',
          salary_max_rub: dto.salary_max_rub ?? 0,
          work_format: dto.work_format ?? 'unknown',
        },
      })
    ).vacancy;
  }

  @Post('vacancies/:id/draft')
  @ApiOperation({ summary: 'Run analysis and draft a cover letter' })
  async draft(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) {
    return (await this.applications.rpc.draftVacancy({ user_id: req.user.user_id, id })).vacancy;
  }

  @Put('vacancies/:id/letter')
  @ApiOperation({ summary: 'Save an edited cover letter' })
  async letter(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApplicationLetterDto) {
    return (
      await this.applications.rpc.reviewVacancy({ user_id: req.user.user_id, id, cover_letter: dto.cover_letter })
    ).vacancy;
  }

  @Post('vacancies/:id/submit')
  @ApiOperation({ summary: 'Explicitly approve a specific vacancy and cover letter for delivery' })
  async submit(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApplicationLetterDto) {
    return (await this.applications.rpc.queueVacancy({ user_id: req.user.user_id, id, cover_letter: dto.cover_letter }))
      .vacancy;
  }

  @Post('connections/:provider')
  @ApiOperation({ summary: 'Generate a short-lived, single-use integration code' })
  async code(@Req() req: Request, @Param() { provider }: ApplicationProviderDto) {
    return (await this.applications.rpc.createConnectionCode({ user_id: req.user.user_id, provider })).code;
  }

  @Delete('connections/:provider')
  @ApiOperation({ summary: 'Disconnect the selected integration' })
  async disconnect(@Req() req: Request, @Param() { provider }: ApplicationProviderDto) {
    return (await this.applications.rpc.disconnect({ user_id: req.user.user_id, provider })).connections;
  }
}

@ApiTags('applications')
@Controller('api/v1/applications')
export class ApplicationPairingController {
  constructor(private readonly applications: GatewayApplicationsService) {}

  @Post('connect-hh')
  @ApiOperation({ summary: 'Verify and attach Playwright storage state using a single-use pairing code' })
  async finish(@Body() dto: FinishHhConnectionDto) {
    return (await this.applications.pairing.finishHhConnection(dto)).connections;
  }
}
