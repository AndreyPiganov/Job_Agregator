import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ParsingTaskService } from './parsing-task.service';
import { VacancyParsingService } from '../services/vacancy-parsing.service';
import { UserServiceClient } from '../clients/user-service.client';

@Injectable()
export class ParsingSchedulerService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly intervalMs: number;

  constructor(
    private readonly config: ConfigService,
    private readonly taskService: ParsingTaskService,
    private readonly parsingService: VacancyParsingService,
    private readonly userServiceClient: UserServiceClient,
  ) {
    // Default: every hour
    this.intervalMs = this.config.get<number>('parsing.scheduleIntervalMs', 3600000);
  }

  onModuleInit(): void {
    const enabled = this.config.get<boolean>('parsing.scheduleEnabled', false);
    
    if (enabled) {
      console.log(`[ParsingScheduler] Starting hourly parsing schedule (interval: ${this.intervalMs}ms)`);
      this.start();
    } else {
      console.log('[ParsingScheduler] Scheduled parsing disabled');
    }
  }

  onModuleDestroy(): void {
    this.stop();
  }

  private start(): void {
    if (this.timer) return;
    
    // Run immediately on start
    void this.runScheduledParsing();
    
    // Then run periodically
    this.timer = setInterval(() => {
      void this.runScheduledParsing();
    }, this.intervalMs);
  }

  private stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private async runScheduledParsing(): Promise<void> {
    console.log('[ParsingScheduler] Running scheduled parsing...');
    
    try {
      // Get all users with HH connected
      const userIds = await this.userServiceClient.getUsersWithHhConnected();
      
      if (userIds.length === 0) {
        console.log('[ParsingScheduler] No users with HH connection found');
        return;
      }
      
      console.log(`[ParsingScheduler] Found ${userIds.length} users with HH connection`);
      
      // Create tasks for each user
      for (const userId of userIds) {
        const task = this.taskService.create(userId);
        
        // Run parsing in background
        void this.runTask(task.id);
      }
    } catch (error) {
      console.error('[ParsingScheduler] Scheduled parsing failed:', error);
    }
  }

  private async runTask(taskId: string): Promise<void> {
    const task = this.taskService.get(taskId);
    
    try {
      // Mark as running
      this.taskService.updateStatus(taskId, 'running' as any);
      
      // Perform parsing
      await this.parsingService.parseVacanciesAsync(task);
      
      // Mark as completed
      this.taskService.updateStatus(taskId, 'completed' as any, {
        createdVacancies: (task as any).createdVacancies,
        skippedVacancies: (task as any).skippedVacancies,
      });
    } catch (error) {
      // Mark as failed
      this.taskService.updateStatus(taskId, 'failed' as any, {
        error: (error as Error).message,
      });
    }
  }

  @Cron(CronExpression.EVERY_HOUR)
  async handleCron(): Promise<void> {
    const enabled = this.config.get<boolean>('parsing.scheduleEnabled', false);
    if (!enabled) return;
    
    await this.runScheduledParsing();
  }
}
