import { ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Matches, ValidateIf } from 'class-validator';
import { CreateAlbumDto } from './create-album.dto';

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
    description:
      'Required for tagSlugs or categoryIds. Read from the admin album detail.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  classificationVersion?: string;
}
