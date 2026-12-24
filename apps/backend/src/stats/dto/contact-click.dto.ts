import { IsIn, IsOptional, IsString, NotContains } from 'class-validator';
import { contactChannels, type ContactChannel } from '../daily-stat';

export class ContactClickDto {
  @IsIn(contactChannels)
  channel: ContactChannel;

  @IsOptional()
  @IsString()
  @NotContains('\0') // PostgreSQL rejects NUL in text
  albumSlug?: string;
}
