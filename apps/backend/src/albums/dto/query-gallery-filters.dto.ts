import { PickType } from '@nestjs/swagger';
import { QueryAlbumsDto } from './query-albums.dto';

/** The same filters as the public album list. */
export class QueryGalleryFiltersDto extends PickType(QueryAlbumsDto, [
  'category',
  'tag',
  'search',
  'locale',
] as const) {}
