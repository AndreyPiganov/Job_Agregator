import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ParsingTask, ParsingTaskStatus } from './parsing-task.entity';

@Injectable()
export class ParsingTaskService {
  private readonly tasks = new Map<string, ParsingTask>();

  create(userId: string, query?: string, area?: string): ParsingTask {
    const task: ParsingTask = {
      id: randomUUID(),
      userId,
      status: ParsingTaskStatus.PENDING,
      query,
      area,
    };
    this.tasks.set(task.id, task);
    return task;
  }

  get(taskId: string): ParsingTask {
    const task = this.tasks.get(taskId);
    if (!task) {
      throw new NotFoundException(`Parsing task ${taskId} not found`);
    }
    return task;
  }

  updateStatus(
    taskId: string,
    status: ParsingTaskStatus,
    updates?: Partial<ParsingTask>,
  ): ParsingTask {
    const task = this.get(taskId);
    const updated: ParsingTask = {
      ...task,
      ...updates,
      status,
      startedAt: status === ParsingTaskStatus.RUNNING ? task.startedAt ?? new Date() : task.startedAt,
      completedAt:
        status === ParsingTaskStatus.COMPLETED || status === ParsingTaskStatus.FAILED
          ? new Date()
          : task.completedAt,
    };
    this.tasks.set(taskId, updated);
    return updated;
  }

  listByUser(userId: string): ParsingTask[] {
    return Array.from(this.tasks.values())
      .filter((task) => task.userId === userId)
      .sort((a, b) => {
        const aTime = a.startedAt?.getTime() ?? 0;
        const bTime = b.startedAt?.getTime() ?? 0;
        return bTime - aTime; // newest first
      });
  }

  listRunning(): ParsingTask[] {
    return Array.from(this.tasks.values()).filter(
      (task) => task.status === ParsingTaskStatus.RUNNING,
    );
  }
}
