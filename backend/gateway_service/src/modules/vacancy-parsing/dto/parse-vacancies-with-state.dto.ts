import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ParseVacanciesWithStateDto {
  @ApiProperty({ description: 'Browser storage state from HH.ru session' })
  @IsNotEmpty()
  @IsString()
  storage_state!: string;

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
