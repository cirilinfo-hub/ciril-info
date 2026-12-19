import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../common/http/pagination.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty string from a form means "clear it". */
const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);

export class PromotionPatchDto {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 160) title?: string;
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(2000) description?: string | null;
  @IsOptional() @IsBoolean() showBanner?: boolean;
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(255) bannerText?: string | null;
  @IsOptional() @IsBoolean() showPopup?: boolean;
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(160) popupTitle?: string | null;
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(600) popupBody?: string | null;
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(60) ctaLabel?: string | null;
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(500) ctaUrl?: string | null;
  /** Code of an existing coupon to show with the offer. */
  @IsOptional() @Transform(blankToNull) @IsString() @MaxLength(64) couponCode?: string | null;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsOptional() @Transform(blankToNull) @IsDateString() endsAt?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class PromotionDto extends PromotionPatchDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 160) override title: string = '';
  @ApiProperty() @IsDateString() override startsAt: string = '';
}

export class PromotionListQuery extends ListQueryDto {}
