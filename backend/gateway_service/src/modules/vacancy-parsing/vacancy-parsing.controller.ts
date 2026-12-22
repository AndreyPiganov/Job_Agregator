import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthPrincipal, AuthenticatedRequest } from '../auth/interfaces/auth.interfaces';
import { ParseVacanciesDto } from './dto/parse-vacancies.dto';
import { VacancyParsingService } from './services/vacancy-parsing.service';

type Request = AuthenticatedRequest<AuthPrincipal>;

@ApiTags('vacancy-parsing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/v1/vacancies')
export class VacancyParsingController {
  constructor(private readonly parsingService: VacancyParsingService) {}

  @Post('parse')
  @ApiOperation({ summary: 'Queue public HH discovery for the last day (async)' })
  async parse(@Req() req: Request, @Body() dto: ParseVacanciesDto) {
    return this.parsingService.start(req.user.user_id, dto.query, dto.area);
  }

  @Get('parse/:taskId')
  @ApiOperation({ summary: 'Get parsing task status' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async getTaskStatus(@Req() req: Request, @Param('taskId') taskId: string) {
    return this.parsingService.status(req.user.user_id, taskId);
  }

  @Get('parse')
  @ApiOperation({ summary: 'List user parsing tasks' })
  async listTasks(@Req() req: Request) {
    return this.parsingService.list(req.user.user_id);
  }
}
