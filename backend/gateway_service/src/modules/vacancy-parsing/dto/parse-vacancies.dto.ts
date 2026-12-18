import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ParseVacanciesDto {
  @ApiProperty({ description: 'Search query for vacancies', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

  @ApiProperty({ description: 'Area/region ID', required: false })
  @IsOptional()
  @IsString()
  area?: string;
}
