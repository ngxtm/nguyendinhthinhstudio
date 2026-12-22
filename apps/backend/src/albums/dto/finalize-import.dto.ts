import { ApiProperty, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { CreateAlbumDto, IsShootDate } from './create-album.dto';

class ApprovedImage {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  id!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  altText!: string;

  // Omitted for ordinary imports. Null and an empty string are distinct
  // previous values in albums imported by the original CLI.
  @ApiProperty({ required: false, type: String, nullable: true })
  @IsOptional()
  @IsString()
  @Matches(/^\s*$/)
  expectedBlankAlt?: string | null;
}

// Only fields actually approved by the importer. No status or admin-only fields.
export class FinalizeImportDto extends PickType(CreateAlbumDto, [
  'title',
  'metaTitle',
  'metaDescription',
]) {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  slug!: string;

  @ApiProperty({ example: '2026-07-01' })
  @IsShootDate()
  shootDate!: string;

  @ApiProperty()
  @Matches(/^[a-f0-9]{64}$/)
  classificationVersion!: string;

  @ApiProperty({ required: false, enum: ['draft', 'published'] })
  @IsOptional()
  @IsIn(['draft', 'published'])
  expectedStatus?: 'draft' | 'published';

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  tagSlugs!: string[];

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  categoryIds!: string[];

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  coverImageId!: string;

  @ApiProperty({ type: [ApprovedImage] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((image: ApprovedImage) => image?.id)
  @ValidateNested({ each: true })
  @Type(() => ApprovedImage)
  images!: ApprovedImage[];
}
