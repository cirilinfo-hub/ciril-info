import { COUNTRY_CODES, type CountryCode } from '../../common/geo/markets.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { Equals, IsEmail, IsIn, IsObject, IsOptional, IsString, ValidateNested, Length, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { PostalAddressDto } from '../tenants/addresses.dto.js';
import { PORTALS, type Portal } from './auth.types.js';
import { TOURS, type Tour } from './tours.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class RegisterDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 80) firstName!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 80) lastName!: string;
  @ApiProperty() @Transform(trim) @IsEmail({}, { message: 'Enter a valid email address.' }) @MaxLength(254) email!: string;
  /** Not needed when signing up with Google. */
  @ApiPropertyOptional({ minLength: 10 }) @ValidateIf((o: RegisterDto) => !o.googleToken) @IsString() @MinLength(10, { message: 'Use at least 10 characters.' }) @MaxLength(128) password?: string;
  /** From "Continue with Google": proves the email address, which is then used instead of `email`. */
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2048) googleToken?: string;
  @ApiProperty({ description: 'Business or organisation name' }) @Transform(trim) @IsString() @Length(2, 160) organisationName!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @Matches(/^\+?[0-9 ()-]{6,24}$/, { message: 'Enter a valid phone number.' }) phone?: string;
  /** The code from a referral link, when the person came through one. An unknown code is ignored. */
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(32) referralCode?: string;
  /** Where the organisation is: IN, US, CA or AU (default IN). Sets the currency it is billed in. */
  @ApiPropertyOptional({ enum: COUNTRY_CODES, default: 'IN' }) @IsOptional() @IsIn(COUNTRY_CODES, { message: 'Choose a country we serve.' }) country?: CountryCode;
  @ApiPropertyOptional({ type: PostalAddressDto, description: 'Billing address, in the chosen country.' })
  @IsOptional() @IsObject() @ValidateNested() @Type(() => PostalAddressDto) address?: PostalAddressDto;
  @ApiProperty({ description: 'Must be true: accepts the Terms and Privacy Policy' })
  @Equals(true, { message: 'Please accept the Terms and Privacy Policy.' })
  acceptTerms!: boolean;
}

export class LoginDto {
  @ApiProperty() @Transform(trim) @IsEmail({}, { message: 'Enter a valid email address.' }) @MaxLength(254) email!: string;
  @ApiProperty() @IsString() @Length(1, 128) password!: string;
  @ApiProperty({ enum: PORTALS }) @IsIn(PORTALS) portal!: Portal;
}

export class TourDto {
  @ApiProperty({ enum: TOURS }) @IsIn(TOURS) tour: Tour = 'customer';
}

export class MfaVerifyDto {
  @ApiProperty() @IsString() @MaxLength(2048) mfaToken!: string;
  @ApiPropertyOptional({ example: '123456' }) @IsOptional() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' }) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(8, 32) recoveryCode?: string;
}

export class MfaCodeDto {
  @ApiProperty({ example: '123456' }) @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' }) code!: string;
}

export class MfaDisableDto {
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code.' }) code?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(8, 32) recoveryCode?: string;
}

export class EmailDto {
  @ApiProperty() @Transform(trim) @IsEmail({}, { message: 'Enter a valid email address.' }) @MaxLength(254) email!: string;
}

export class ForgotPasswordDto extends EmailDto {
  @ApiProperty({ enum: PORTALS }) @IsIn(PORTALS) portal!: Portal;
}

export class TokenDto {
  @ApiProperty() @IsString() @Length(20, 128) token!: string;
}

export class ResetPasswordDto extends TokenDto {
  @ApiProperty({ minLength: 10 }) @IsString() @MinLength(10, { message: 'Use at least 10 characters.' }) @MaxLength(128) password!: string;
}

export class ChangePasswordDto {
  @ApiProperty() @IsString() @Length(1, 128) currentPassword!: string;
  @ApiProperty({ minLength: 10 }) @IsString() @MinLength(10, { message: 'Use at least 10 characters.' }) @MaxLength(128) newPassword!: string;
}

export class PortalQueryDto {
  @ApiProperty({ enum: PORTALS }) @IsIn(PORTALS) portal!: Portal;
}
