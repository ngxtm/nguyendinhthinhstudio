import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { isAlbumDate } from '@ndt/types/album-input.cjs';
import {
  IsIn,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsBoolean,
  IsDateString,
  ValidateBy,
} from 'class-validator';

export function IsShootDate() {
  return ValidateBy({
    name: 'isShootDate',
    validator: {
      validate: isAlbumDate,
      defaultMessage: () =>
        'shootDate must be a valid YYYY-MM-DD calendar date',
    },
  });
}

export const albumStatuses = ['draft', 'published', 'scheduled'] as const;

export function normalizeAlbumStatus(value: unknown) {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateAlbumDto {
  @ApiProperty({
    example: 'Nàng Sen - Beauty Collection',
    description: 'Album title',
  })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({
    example: 'nang-sen-beauty-collection',
    description: 'URL-friendly slug (auto-generated if not provided)',
    required: false,
  })
  @IsString()
  @IsOptional()
  slug?: string;

  @ApiProperty({
    example: 'Beautiful collection of lotus-themed beauty photos',
    description: 'Album description',
    required: false,
  })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiProperty({
    example: '2024-06-15',
    description: 'Date when the photos were taken (YYYY-MM-DD)',
    required: false,
    type: String,
    nullable: true,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && !value.trim() ? null : value,
  )
  @IsShootDate()
  @IsOptional()
  shootDate?: string | null;

  @ApiProperty({
    example: ['uuid-of-category'],
    description: 'Category IDs (UUID) including sub-categories',
    required: false,
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  categoryIds?: string[];

  @ApiProperty({
    example: ['nang-tho', 'nha-trang', 'bien'],
    description: 'Tag slugs to associate with album',
    required: false,
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tagSlugs?: string[];

  @ApiProperty({
    example: 'draft',
    description: 'Publishing status',
    enum: [...albumStatuses],
    default: 'draft',
  })
  @Transform(({ value }) => normalizeAlbumStatus(value))
  @IsIn(albumStatuses)
  @IsOptional()
  status?: string;

  @ApiProperty({
    example: '2024-12-31T00:00:00Z',
    description: 'Scheduled publish date/time',
    required: false,
  })
  @IsDateString()
  @IsOptional()
  scheduledPublishAt?: string;

  @ApiProperty({
    example: false,
    description: 'Featured on homepage',
    default: false,
  })
  @IsBoolean()
  @IsOptional()
  isFeatured?: boolean;

  @ApiProperty({
    example: 1,
    description: 'Featured order (lower = higher priority)',
    required: false,
  })
  @IsOptional()
  featuredOrder?: number;

  @ApiProperty({
    example: 'https://drive.google.com/drive/folders/xxx',
    description: 'Google Drive link for original photos',
    required: false,
  })
  @IsString()
  @IsOptional()
  googleDriveLink?: string;

  @ApiProperty({
    example: 'Nàng Sen - Beauty Photos | NDTStudio',
    description: 'SEO meta title',
    required: false,
  })
  @IsString()
  @IsOptional()
  metaTitle?: string;

  @ApiProperty({
    example:
      'Stunning beauty photography collection featuring lotus theme at Nha Trang beach',
    description: 'SEO meta description',
    required: false,
  })
  @IsString()
  @IsOptional()
  metaDescription?: string;
}
