import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthPrincipal, AuthenticatedRequest } from '../auth/interfaces/auth.interfaces';
import { ParseVacanciesDto } from './dto/parse-vacancies.dto';
import { VacancyParsingService } from './services/vacancy-parsing.service';
import { ParsingTaskService } from './tasks/parsing-task.service';
import { ParsingTaskStatus } from './tasks/parsing-task.entity';

type Request = AuthenticatedRequest<AuthPrincipal>;

@ApiTags('vacancy-parsing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/v1/vacancies')
export class VacancyParsingController {
  constructor(
    private readonly parsingService: VacancyParsingService,
    private readonly taskService: ParsingTaskService,
  ) {}

  @Post('parse')
  @ApiOperation({ summary: 'Trigger vacancy parsing from HH.ru (async)' })
  async parse(@Req() req: Request, @Body() dto: ParseVacanciesDto) {
    const userId = req.user.user_id;
    
    // Create task
    const task = this.taskService.create(userId, dto.query, dto.area);
    
    // Start parsing in background
    void this.runParsingTask(task.id);
    
    return {
      taskId: task.id,
      status: task.status,
      message: 'Parsing started',
    };
  }

  @Get('parse/:taskId')
  @ApiOperation({ summary: 'Get parsing task status' })
  @ApiParam({ name: 'taskId', description: 'Task ID' })
  async getTaskStatus(@Req() req: Request, @Param('taskId') taskId: string) {
    const userId = req.user.user_id;
    const task = this.taskService.get(taskId);
    
    // Verify ownership
    if (task.userId !== userId) {
      throw new Error('Access denied');
    }
    
    return {
      taskId: task.id,
      status: task.status,
      startedAt: task.startedAt,
      completedAt: task.completedAt,
      error: task.error,
      createdVacancies: task.createdVacancies,
      skippedVacancies: task.skippedVacancies,
    };
  }

  @Get('parse')
  @ApiOperation({ summary: 'List user parsing tasks' })
  async listTasks(@Req() req: Request) {
    const userId = req.user.user_id;
    const tasks = this.taskService.listByUser(userId);
    
    return {
      tasks: tasks.map((task) => ({
        taskId: task.id,
        status: task.status,
        startedAt: task.startedAt,
        completedAt: task.completedAt,
        createdVacancies: task.createdVacancies,
        skippedVacancies: task.skippedVacancies,
      })),
    };
  }

  private async runParsingTask(taskId: string): Promise<void> {
    const task = this.taskService.get(taskId);
    
    try {
      // Mark as running
      this.taskService.updateStatus(taskId, ParsingTaskStatus.RUNNING);
      
      // Perform parsing
      await this.parsingService.parseVacanciesAsync(task);
      
      // Mark as completed
      this.taskService.updateStatus(taskId, ParsingTaskStatus.COMPLETED, {
        createdVacancies: (task as any).createdVacancies,
        skippedVacancies: (task as any).skippedVacancies,
      });
    } catch (error) {
      // Mark as failed
      this.taskService.updateStatus(taskId, ParsingTaskStatus.FAILED, {
        error: (error as Error).message,
      });
    }
  }
}
