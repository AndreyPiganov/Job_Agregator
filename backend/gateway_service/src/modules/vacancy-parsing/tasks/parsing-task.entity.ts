export enum ParsingTaskStatus {
  PENDING = 'pending',
  RUNNING = 'running',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

export interface ParsingTask {
  id: string;
  userId: string;
  status: ParsingTaskStatus;
  query?: string;
  area?: string;
  startedAt?: Date;
  completedAt?: Date;
  error?: string;
  createdVacancies?: number;
  skippedVacancies?: number;
}
