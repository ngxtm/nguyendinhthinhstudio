import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class SuggestionTarget {
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  tagId?: string;

  // Gallery navigation seeded text keys before new categories used UUIDs.
  @ApiPropertyOptional({ example: 'gallery-category-wedding', maxLength: 128 })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/)
  categoryId?: string;
}

export class PreviewSuggestions extends SuggestionTarget {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10000 })
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;
}

export class DraftMeaning extends SuggestionTarget {
  @ApiProperty({ enum: ['tag', 'category'] })
  @IsIn(['tag', 'category'])
  kind: 'tag' | 'category';

  // The name in the form, which may not be saved yet.
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;
}

export class ScanPage {
  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 10000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page = 1;
}

export class ReviewDecision {
  @ApiProperty({ enum: ['approve', 'dismiss'] })
  @IsIn(['approve', 'dismiss'])
  action: 'approve' | 'dismiss';

  @ApiProperty({ type: [String], minItems: 1, maxItems: 20 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids: string[];
}

export class ReviewPage extends ScanPage {
  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  scanId?: string;
}

export class ListSuggestionCandidates extends SuggestionTarget {
  @ApiPropertyOptional({ enum: ['true'] })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['true'])
  includeTotal?: 'true';

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;
}
