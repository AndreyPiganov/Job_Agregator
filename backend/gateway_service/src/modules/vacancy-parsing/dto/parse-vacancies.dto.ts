import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class ParseVacanciesDto {
  @ApiProperty({ description: 'Search query for vacancies', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

  @ApiProperty({ description: 'Area/region ID', required: false })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{0,10}$/)
  area?: string;
}
