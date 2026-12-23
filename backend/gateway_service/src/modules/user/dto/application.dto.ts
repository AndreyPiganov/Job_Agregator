import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class ApplicationSettingsDto {
  @ApiProperty({ isArray: true, enum: ['node', 'go', 'devops'] })
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(['node', 'go', 'devops'], { each: true })
  tracks!: string[];

  @ApiProperty({ minimum: 0 })
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  minimum_salary_rub!: number;

  @ApiProperty()
  @IsBoolean()
  remote_only!: boolean;

  @ApiProperty({ minimum: 85, maximum: 100 })
  @IsInt()
  @Min(85)
  @Max(100)
  minimum_match!: number;

  @ApiProperty({ minimum: 1, maximum: 20 })
  @IsInt()
  @Min(1)
  @Max(20)
  daily_limit!: number;

  @ApiProperty({ enum: ['draft', 'manual', 'auto'] })
  @IsIn(['draft', 'manual', 'auto'])
  mode!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  resume_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-z0-9_-]{8,100}$/i)
  hh_resume_id?: string;
}

const telegramEvents = ['draft', 'applied', 'attention', 'invitation'];

export class TelegramPreferencesDto {
  @ApiProperty({ isArray: true, enum: telegramEvents })
  @IsArray()
  @ArrayMaxSize(telegramEvents.length)
  @IsIn(telegramEvents, { each: true })
  disabled_events!: string[];
}

export class AnalysisResumeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  resume_id!: string;
}

export class ApplicationVacancyDto {
  @ApiProperty({ example: 'https://hh.ru/vacancy/123456789' })
  @IsString()
  @MaxLength(2048)
  url!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(240)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  salary_max_rub?: number;

  @ApiPropertyOptional({ enum: ['unknown', 'remote', 'hybrid', 'office'] })
  @IsOptional()
  @IsIn(['unknown', 'remote', 'hybrid', 'office'])
  work_format?: string;
}

export class ApplicationLetterDto {
  @ApiProperty({ maxLength: 3000 })
  @IsString()
  @MinLength(1)
  @MaxLength(3000)
  cover_letter!: string;
}

export class ApplicationProviderDto {
  @ApiProperty({ enum: ['hh', 'telegram', 'habr'] })
  @IsIn(['hh', 'telegram', 'habr'])
  provider!: string;
}

export class FinishHhConnectionDto {
  @ApiProperty({ writeOnly: true, example: '1234' })
  @Matches(/^\d{4,8}$/)
  code!: string;

  @ApiProperty({ writeOnly: true })
  @IsString()
  @MaxLength(75_000)
  storage_state!: string;
}

export class StartHhConnectionDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsString()
  @MaxLength(320)
  identifier!: string;
}

export class VerifyHhConnectionDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @MaxLength(100)
  connect_id!: string;

  @ApiProperty({ writeOnly: true, example: '1234' })
  @Matches(/^\d{4,8}$/)
  code!: string;
}

export class TelegramLoginDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[a-zA-Z0-9_-]{43}$/)
  state?: string;
}

// --- Habr Карьера: привязка по email + пароль ---

export class StartHabrConnectionDto {
  // Тело пустое: user_id берётся из JWT.
}

export class VerifyHabrConnectionDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  connect_id!: string;

  @ApiProperty({ writeOnly: true, example: 'user@example.com' })
  @IsEmail()
  @MaxLength(320)
  email!: string;

  @ApiProperty({ writeOnly: true })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}
