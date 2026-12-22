import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsObject,
  Matches,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CreateAlbumDto } from './create-album.dto';

class TagAddition {
  @ApiProperty()
  @Matches(/\S/)
  id!: string;

  @ApiProperty()
  @Matches(/\S/)
  slug!: string;
}

export class UpdateAlbumDto extends PartialType(CreateAlbumDto) {
  @ApiPropertyOptional({ type: String, nullable: true })
  declare description?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  declare metaTitle?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  declare metaDescription?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  declare googleDriveLink?: string | null;

  @ApiPropertyOptional({
    type: [TagAddition],
    description: 'Append approved tags without replacing existing assignments.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((tag: TagAddition) => tag?.id)
  @ArrayUnique((tag: TagAddition) => tag?.slug)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => TagAddition)
  addTags?: TagAddition[];

  @ApiPropertyOptional({
    description:
      'Required for tagSlugs, addTags or categoryIds. Read from the admin album detail.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  classificationVersion?: string;
}
