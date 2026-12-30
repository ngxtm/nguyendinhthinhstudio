import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsNumber,
  Min,
  Max,
  IsEnum,
  IsIn,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

import { LocalizableQuery } from '../../content-translations/content-locale';

export class QueryAlbumsDto extends LocalizableQuery {
  @ApiProperty({
    example: 'id-1,id-2',
    description: 'Only these albums (public list, at most 50). Empty: none.',
    required: false,
  })
  @IsString()
  @MaxLength(3300)
  @IsOptional()
  ids?: string;

  @ApiProperty({
    example: 'published',
    description: 'Filter by status',
    enum: ['draft', 'published', 'scheduled', 'all'],
    required: false,
    default: 'published',
  })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiProperty({
    example: 'wedding',
    description: 'Filter by category',
    required: false,
  })
  @IsString()
  @IsOptional()
  category?: string;

  @ApiProperty({
    example: 'birthday,studio',
    description: 'Filter by tag slugs. Albums must have every tag listed.',
    required: false,
  })
  @IsString()
  @IsOptional()
  tag?: string;

  @ApiProperty({
    example: 'true',
    description: 'Only albums without any tag. The public list ignores this.',
    enum: ['true'],
    required: false,
  })
  @IsIn(['true'])
  @IsOptional()
  untagged?: 'true';

  @ApiProperty({
    example: 'wedding',
    description: 'Search keyword across title, slug, categories, and tags',
    required: false,
  })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiProperty({
    example: true,
    description: 'Filter featured albums only',
    required: false,
  })
  @IsOptional()
  isFeatured?: boolean;

  @ApiProperty({
    example: 20,
    description: 'Number of albums to return',
    required: false,
    default: 20,
    minimum: 1,
    maximum: 50,
  })
  @IsNumber()
  @Min(1)
  @Max(50)
  @Type(() => Number)
  @IsOptional()
  limit?: number = 20;

  @ApiProperty({
    example: 1,
    description: 'Page number for admin pagination',
    required: false,
    minimum: 1,
  })
  @IsNumber()
  @Min(1)
  @Type(() => Number)
  @IsOptional()
  page?: number;

  @ApiProperty({
    example: 'album-id-xxx',
    description: 'Cursor for pagination (last album ID from previous page)',
    required: false,
  })
  @IsString()
  @IsOptional()
  cursor?: string;

  @ApiProperty({
    example: 'newest',
    description: 'Sort order',
    enum: ['newest', 'oldest', 'popular', 'featured', 'gallery'],
    required: false,
    default: 'newest',
  })
  @IsEnum(['newest', 'oldest', 'popular', 'featured', 'gallery'])
  @IsOptional()
  sortBy?: 'newest' | 'oldest' | 'popular' | 'featured' | 'gallery' = 'newest';
}
