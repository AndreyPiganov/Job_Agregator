import { Type } from 'class-transformer';
import { IsBoolean, IsNumber, IsOptional, IsString, Matches, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateVacancyDto {
  @ApiProperty({
    description: 'Vacancy title',
    example: 'Senior Go Developer',
    minLength: 1,
    maxLength: 200,
    pattern: '.*\\S.*',
  })
  @IsString()
  title!: string;

  @ApiProperty({
    description: 'Full vacancy description',
    example: 'Develop and maintain backend services in Go.',
    minLength: 1,
    maxLength: 10000,
    pattern: '.*\\S.*',
  })
  @IsString()
  description!: string;

  @ApiPropertyOptional({
    description: 'Legacy exact salary; do not combine with salary_from/salary_to',
    example: 250000,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  salary?: number;

  @ApiPropertyOptional({ description: 'Lower salary bound; requires currency', example: 200000, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  salary_from?: number;

  @ApiPropertyOptional({ description: 'Upper salary bound, not below salary_from', example: 300000, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ allowInfinity: false, allowNaN: false })
  @Min(0)
  salary_to?: number;

  @ApiPropertyOptional({
    description: 'Currency code; omitted when salary is unknown',
    example: 'RUB',
    pattern: '^[A-Z]{3}$',
  })
  @IsOptional()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiPropertyOptional({ description: 'true: before tax; false: after tax; omitted: unknown' })
  @IsOptional()
  @IsBoolean()
  salary_gross?: boolean;

  @ApiProperty({
    description: 'Link to the original vacancy',
    example: 'https://example.com/vacancies/123',
    format: 'uri',
    maxLength: 2048,
  })
  @IsString()
  link!: string;

  @ApiProperty({
    description: 'Vacancy city; empty string if the source does not specify a city',
    example: 'Moscow',
    minLength: 0,
    maxLength: 100,
  })
  @IsString()
  city!: string;

  @ApiProperty({
    description: 'Company name',
    example: 'Yandex',
    minLength: 1,
    maxLength: 200,
    pattern: '.*\\S.*',
  })
  @IsString()
  company_name!: string;
}
