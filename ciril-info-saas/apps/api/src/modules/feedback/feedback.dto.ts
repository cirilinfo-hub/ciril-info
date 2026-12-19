import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { ListQueryDto } from '../../common/http/pagination.js';
import { FEEDBACK_CATEGORIES } from './feedback-rules.js';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class SubmitFeedbackDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) rating: number = 0;
  @ApiProperty({ enum: FEEDBACK_CATEGORIES }) @IsIn(FEEDBACK_CATEGORIES) category: (typeof FEEDBACK_CATEGORIES)[number] = 'OTHER';
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 2000, { message: 'Write your feedback (up to 2,000 characters).' }) message: string = '';
  @IsOptional() @IsString() @MaxLength(2000) page?: string;
  @IsOptional() @IsBoolean() contactOk?: boolean;
}

export class FeedbackListQuery extends ListQueryDto {
  @IsOptional() @IsIn(FEEDBACK_CATEGORIES) category?: (typeof FEEDBACK_CATEGORIES)[number];
  @IsOptional() @Transform(({ value }) => (value === undefined || value === '' ? undefined : Number(value))) @IsInt() @Min(1) @Max(5) rating?: number;
  @IsOptional() @IsIn(['NEW', 'READ']) status?: 'NEW' | 'READ';
}
