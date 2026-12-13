import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { ListQueryDto } from '../../common/http/pagination.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty string from a form means "clear it". */
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export const ANNOUNCEMENT_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;

export class AnnouncementPatchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 200) title?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(1, 5000, { message: 'Write the announcement (up to 5,000 characters).' }) body?: string;
  /** YYYY-MM-DD */
  @IsOptional() @Transform(blankToNull) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Enter the last day as a date.' }) expiresOn?: string | null;
}
export class AnnouncementDto extends AnnouncementPatchDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 200) override title: string = '';
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 5000, { message: 'Write the announcement (up to 5,000 characters).' }) override body: string = '';
}

export class PublishAnnouncementDto {
  @IsOptional() @IsBoolean() bell?: boolean;
  @IsOptional() @IsBoolean() email?: boolean;
}

export class AnnouncementListQuery extends ListQueryDto {
  @IsOptional() @IsIn(ANNOUNCEMENT_STATUSES) status?: (typeof ANNOUNCEMENT_STATUSES)[number];
}
