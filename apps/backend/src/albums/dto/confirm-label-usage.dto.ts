import { ApiProperty } from '@nestjs/swagger';
import { Matches, ValidateIf } from 'class-validator';

export class ConfirmLabelUsageDto {
  @ApiProperty({ description: 'Version returned by the label usage preview' })
  @ValidateIf((_, value) => value !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  usageVersion!: string;
}
