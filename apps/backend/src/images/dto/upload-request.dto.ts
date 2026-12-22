import { ApiProperty } from '@nestjs/swagger';
import { uploadFilenamePattern } from '@ndt/types/album-input.cjs';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

export class UploadRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  albumId!: string;

  @ApiProperty({
    required: false,
    enum: ['draft'],
    description: 'Restrict an import to its original draft',
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['draft'])
  expectedAlbumStatus?: 'draft';

  @ApiProperty({ example: 'photo.jpg' })
  @IsString()
  @IsNotEmpty()
  @Matches(uploadFilenamePattern)
  filename!: string;

  @ApiProperty({ maximum: 5_242_880 })
  @IsInt()
  @Min(1)
  @Max(5_242_880)
  fileSize!: number;

  @ApiProperty({ enum: ['image/webp'] })
  @IsIn(['image/webp'])
  contentType!: 'image/webp';

  @ApiProperty({ pattern: '^[0-9a-f]{64}$' })
  @Matches(/^[0-9a-f]{64}$/)
  processedSha256!: string;
}
