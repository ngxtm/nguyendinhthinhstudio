import { Type } from 'class-transformer';
import { IsIn } from 'class-validator';

export class ContactReportQueryDto {
  @Type(() => Number)
  @IsIn([7, 30, 90])
  days: number;
}
