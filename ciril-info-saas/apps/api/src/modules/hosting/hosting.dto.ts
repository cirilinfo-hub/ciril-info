import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { ListQueryDto } from '../../common/http/pagination.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SetUpHostingDto {
  @ApiProperty({ description: 'The paid subscription to set up.' }) @IsUUID('4') subscriptionId!: string;
  @ApiProperty({ example: 'example.com' }) @Transform(trim) @IsString() @Length(4, 300, { message: 'Enter the domain name you want to host.' }) domain!: string;
}

export const ACCOUNT_STATUSES = ['PENDING', 'PROVISIONING', 'ACTIVE', 'SUSPENDED', 'CANCELLED', 'FAILED', 'TERMINATED'] as const;

export class AdminHostingListQuery extends ListQueryDto {
  @ApiPropertyOptional({ enum: ACCOUNT_STATUSES }) @IsOptional() @IsIn(ACCOUNT_STATUSES) status?: (typeof ACCOUNT_STATUSES)[number];
  @ApiPropertyOptional({ description: 'Only accounts with a task waiting for staff.' })
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() needsAction?: boolean;
}

export class CompleteTaskDto {
  @ApiPropertyOptional({ description: 'The username you created on the panel. Required when creating an account.' })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(16, { message: 'A panel username has at most 16 characters.' }) panelUsername?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @MaxLength(200) note?: string;
}

export class CannotCompleteDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(3, 255, { message: 'Give a reason of 3 to 255 characters.' }) reason!: string;
}

export class MoveHostingDto {
  @ApiProperty({ description: 'The server to move the account to.' }) @IsUUID('4') serverId!: string;
}

export class SuspendDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(3, 255, { message: 'Give a reason of 3 to 255 characters.' }) @MaxLength(255) reason!: string;
}

const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);
const PANEL_NAME = { message: 'Use up to 16 lower-case letters, digits and underscores.' };

/** Mail, FTP and MySQL servers each have their own rules; this satisfies all of them. */
const PANEL_PASSWORD = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])[\x21-\x7E]{10,64}$/;

/** A password the customer chooses for something in their hosting. Left out, a random one is generated. Never stored. */
export class PanelPasswordDto {
  @ApiPropertyOptional({ description: 'Leave out to have one generated.' })
  @IsOptional() @IsString() @Matches(PANEL_PASSWORD, { message: 'Use 10 to 64 characters with a capital letter, a small letter, a number and a symbol, and no spaces.' }) password?: string;
}

/** The customer's part of a database or database user name; the account's prefix is added for them. */
export class PanelDatabaseDto extends PanelPasswordDto {
  @ApiProperty({ example: 'shop', description: 'Lower-case letters, digits and underscores; the account prefix is added.' })
  @Transform(lower) @IsString() @Matches(/^[a-z0-9_]{1,16}$/, PANEL_NAME) name!: string;
}

export class PanelToggleDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
}

const MAILBOX = { message: 'Use letters, digits, dots, hyphens and underscores before the @.' };
const MAILBOX_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

export class CreateMailboxDto extends PanelPasswordDto {
  @ApiProperty({ example: 'hello', description: 'The part before the @.' }) @Transform(lower) @IsString() @Matches(MAILBOX_RE, MAILBOX) login!: string;
  @ApiProperty({ example: 1024, description: 'Space for this mailbox, in MB.' }) @IsInt() @Min(100, { message: 'Give a mailbox at least 100 MB.' }) @Max(51_200, { message: 'A mailbox can have at most 50 GB.' }) quotaMb!: number;
}

export class UpdateMailboxDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(100, { message: 'Give a mailbox at least 100 MB.' }) @Max(51_200, { message: 'A mailbox can have at most 50 GB.' }) quotaMb?: number;
  @ApiPropertyOptional({ type: [String], description: 'Other names before the @ that deliver here.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @Transform(({ value }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)) : value)) @Matches(MAILBOX_RE, { each: true, ...MAILBOX }) aliases?: string[];
  @ApiPropertyOptional({ type: [String], description: 'Addresses every message is also sent to.' })
  @IsOptional() @IsArray() @ArrayMaxSize(10) @Transform(({ value }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)) : value)) @IsEmail({}, { each: true, message: 'Each forwarding address must be an email address.' }) forwards?: string[];
}

/** A path inside the hosting account's home folder; "" is the home folder. The panel checks it again. */
export class PanelPathQuery {
  @ApiPropertyOptional({ example: 'www/example.com' }) @IsOptional() @IsString() @MaxLength(1024) path?: string;
}

export class PanelFileContentDto {
  @ApiProperty() @IsString() @Length(1, 1024) path!: string;
  @ApiProperty({ description: 'The whole text of the file, at most 512 KB.' }) @IsString() @MaxLength(524_288) content!: string;
}

export class PanelNewFolderDto {
  @ApiProperty({ description: 'The folder to make it in.' }) @IsString() @MaxLength(1024) folder!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 255) name!: string;
}

export class PanelDeleteFilesDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(1024, { each: true }) paths!: string[];
}

export class PanelRenameDto {
  @ApiProperty() @IsString() @Length(1, 1024) path!: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 255) name!: string;
}

export const FTP_KINDS = ['ftp', 'sftp'] as const;

export class CreateFtpAccountDto extends PanelPasswordDto {
  @ApiProperty({ enum: FTP_KINDS }) @IsIn(FTP_KINDS) kind!: (typeof FTP_KINDS)[number];
  @ApiProperty({ example: 'designer' }) @Transform(lower) @IsString() @Matches(/^[a-z0-9_]{1,16}$/, PANEL_NAME) name!: string;
  @ApiProperty({ description: 'Its folder, inside the home folder.' }) @IsString() @MaxLength(1024) folder!: string;
}

export class PhpSettingsDto {
  @ApiProperty({ example: { memory_limit: '256M' } }) @IsObject() settings!: Record<string, string>;
}
