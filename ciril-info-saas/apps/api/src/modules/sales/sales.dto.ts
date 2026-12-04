import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min,
  ValidateIf, ValidateNested,
} from 'class-validator';
import { ListQueryDto } from '../../common/http/pagination.js';
import { COUNTRY_CODES, type CountryCode } from '../../common/geo/markets.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty string from a form means "clear it". */
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const INQUIRY_STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CLOSED', 'SPAM'] as const;
export type InquiryStatusKey = (typeof INQUIRY_STATUSES)[number];
export const QUOTE_STATUSES = ['DRAFT', 'SENT', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED'] as const;
export const RECURRING_CYCLES = ['MONTHLY', 'QUARTERLY', 'YEARLY', 'BIENNIAL', 'TRIENNIAL'] as const;

// ---------- enquiries ----------

export class InquiryListQuery extends ListQueryDto {
  @IsOptional() @IsIn(INQUIRY_STATUSES) status?: InquiryStatusKey;
  /** "me": assigned to the caller. "none": not assigned yet. */
  @IsOptional() @IsIn(['me', 'none']) assigned?: 'me' | 'none';
  /** Only open enquiries whose follow-up date is today or earlier. */
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() due?: boolean;
}

/** Every field is optional: send only what changes. `null` clears the assignee or the follow-up date. */
export class InquiryPatchDto {
  @ApiPropertyOptional({ enum: INQUIRY_STATUSES }) @IsOptional() @IsIn(INQUIRY_STATUSES) status?: InquiryStatusKey;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @IsUUID('4') assignedToId?: string | null;
  @ApiPropertyOptional({ nullable: true, example: '2026-12-02' })
  @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @Matches(DAY, { message: 'Enter the follow-up date as YYYY-MM-DD.' })
  nextFollowUpOn?: string | null;
}

export class InquiryNoteDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 4000, { message: 'Write a note of up to 4,000 characters.' }) body!: string;
}

class ConvertOwnerDto {
  @ApiProperty() @Transform(trim) @IsEmail({}, { message: 'Enter a valid email address.' }) email!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 80) firstName!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 80) lastName!: string;
}

/** Either link an existing customer (`tenantId`), or create one (`organisationName` + `owner`) and invite its owner. */
export class InquiryConvertDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') tenantId?: string;
  @ApiPropertyOptional() @ValidateIf((o: InquiryConvertDto) => !o.tenantId) @Transform(trim) @IsString() @Length(2, 160, { message: 'Enter the organisation name.' }) organisationName?: string;
  @ApiPropertyOptional({ type: ConvertOwnerDto }) @ValidateIf((o: InquiryConvertDto) => !o.tenantId) @ValidateNested() @Type(() => ConvertOwnerDto) owner?: ConvertOwnerDto;
  @ApiPropertyOptional() @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @Matches(/^\+?[0-9 ()-]{6,24}$/, { message: 'Enter a valid phone number.' }) phone?: string | null;
  /** Where the new customer is; sets their currency (default India / INR). */
  @ApiPropertyOptional({ enum: COUNTRY_CODES }) @IsOptional() @IsIn(COUNTRY_CODES, { message: 'Choose a country we serve.' }) country?: CountryCode;
}

// ---------- quotes ----------

export class QuoteLineDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 200, { message: 'Describe each line in up to 200 characters.' }) description!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @Matches(/^\d{4,8}$/, { message: 'A SAC code is 4 to 8 digits.' }) sacCode?: string | null;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(10_000) quantity!: number;
  /** Rupees, before GST. Up to two decimal places. */
  @ApiProperty() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }, { message: 'Enter the price in rupees, with up to two decimals.' }) @Min(0) @Max(100_000_000) unitPrice!: number;
  @ApiProperty() @IsBoolean() recurring!: boolean;
}

export class QuoteDto {
  @ApiProperty() @IsUUID('4') tenantId!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID('4') inquiryId?: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 160, { message: 'Give the quote a title.' }) title!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(8000) notes?: string | null;
  @ApiPropertyOptional({ enum: RECURRING_CYCLES, nullable: true }) @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @IsIn(RECURRING_CYCLES) billingCycle?: (typeof RECURRING_CYCLES)[number] | null;
  @ApiProperty({ example: '2026-12-31' }) @Matches(DAY, { message: 'Enter the date the quote is valid until.' }) validUntil!: string;
  @ApiProperty({ type: [QuoteLineDto] }) @IsArray() @ArrayMinSize(1, { message: 'Add at least one line.' }) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => QuoteLineDto) items!: QuoteLineDto[];
}

/** A draft can be changed in full, except whom it is for. */
export class QuotePatchDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 160, { message: 'Give the quote a title.' }) title!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(8000) notes?: string | null;
  @ApiPropertyOptional({ enum: RECURRING_CYCLES, nullable: true }) @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @IsIn(RECURRING_CYCLES) billingCycle?: (typeof RECURRING_CYCLES)[number] | null;
  @ApiProperty({ example: '2026-12-31' }) @Matches(DAY, { message: 'Enter the date the quote is valid until.' }) validUntil!: string;
  @ApiProperty({ type: [QuoteLineDto] }) @IsArray() @ArrayMinSize(1, { message: 'Add at least one line.' }) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => QuoteLineDto) items!: QuoteLineDto[];
}

export class QuoteListQuery extends ListQueryDto {
  @IsOptional() @IsIn(QUOTE_STATUSES) status?: (typeof QUOTE_STATUSES)[number];
  @IsOptional() @IsUUID('4') tenantId?: string;
  @IsOptional() @IsUUID('4') inquiryId?: string;
}

export class QuoteReasonDto {
  @ApiPropertyOptional() @IsOptional() @Transform(blankToNull) @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) reason?: string | null;
}
