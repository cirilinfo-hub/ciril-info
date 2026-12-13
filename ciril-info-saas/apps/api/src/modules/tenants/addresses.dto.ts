import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const REGION = /^[A-Z0-9]{2,3}$/;

/**
 * A billing address. It is always in the organisation's own country, so the state or province and the postal code are
 * checked against that country's list and format by the service (GET /organisation/addresses/states lists them).
 */
export class PostalAddressDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(3, 200, { message: 'Enter the street address.' }) line1!: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) line2?: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(2, 80, { message: 'Enter the city.' }) city!: string;
  @ApiProperty({ description: 'State, province or territory code: "29" (Karnataka, GST code), "CA" (California), "ON" (Ontario), "NSW".' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @Matches(REGION, { message: 'Choose a state.' }) stateCode!: string;
  @ApiProperty({ example: '560001' }) @Transform(trim) @IsString() @Length(3, 12, { message: 'Enter the postal code.' }) postalCode!: string;
}

export class AddressDto extends PostalAddressDto {
  @ApiPropertyOptional({ example: 'Head office' }) @IsOptional() @Transform(trim) @IsString() @MaxLength(40) label?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class AddressPatchDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(40) label?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(3, 200, { message: 'Enter the street address.' }) line1?: string;
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) line2?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(2, 80, { message: 'Enter the city.' }) city?: string;
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value)) @Matches(REGION, { message: 'Choose a state.' }) stateCode?: string;
  @IsOptional() @Transform(trim) @IsString() @Length(3, 12, { message: 'Enter the postal code.' }) postalCode?: string;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}
