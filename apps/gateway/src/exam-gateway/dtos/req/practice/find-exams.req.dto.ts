import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { exam } from '@server/generated';
import { SortDirection } from '@server/typing';
import { ToStringArray } from '@server/utils';
import { Type } from 'class-transformer';
import {
	IsArray,
	IsEnum,
	IsIn,
	IsInt,
	IsOptional,
	IsPositive,
	IsString,
	Max,
	ValidateNested,
} from 'class-validator';

class ExamFilterOptionsDto implements exam.FindExamsDto_FilterOption {
	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	name?: string;

	@IsArray()
	@IsOptional()
	@IsString({ each: true })
	@ApiPropertyOptional({
		type: [String],
		description: 'Exams with ANY of these tag names (a descendant tag also matches)',
	})
	// one query value (`filter[tags]=X`) arrives as a string
	@ToStringArray()
	tags: string[] = [];

	@IsArray()
	@IsOptional()
	@IsString({ each: true })
	@ApiPropertyOptional({
		type: [String],
		description:
			'Exams with EVERY one of these tag names (or a descendant of each), e.g. ["TOEIC"]',
	})
	// one query value (`filter[tags]=X`) arrives as a string
	@ToStringArray()
	requiredTags: string[] = [];
}

class ExamSortOptionsDto implements exam.FindExamsDto_SortOption {
	@IsIn(['attemptsCount', 'updatedAt'])
	@ApiProperty({ enum: ['attemptsCount', 'updatedAt'] })
	key!: 'attemptsCount' | 'updatedAt';

	@IsEnum(SortDirection)
	@ApiProperty({ enum: SortDirection })
	direction!: SortDirection;
}

const MAX_PAGE_LIMIT = 100;

export class FindExamsDto implements exam.FindExamsDto {
	@Type(() => ExamFilterOptionsDto)
	@IsOptional()
	@ValidateNested()
	@ApiPropertyOptional({ type: () => ExamFilterOptionsDto })
	filter?: ExamFilterOptionsDto;

	@Type(() => ExamSortOptionsDto)
	@IsOptional()
	@ValidateNested()
	@ApiPropertyOptional({ type: () => ExamSortOptionsDto })
	sortBy?: ExamSortOptionsDto;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	cursor?: string;

	@Type(() => Number)
	@IsInt()
	@IsOptional()
	@IsPositive()
	@Max(MAX_PAGE_LIMIT)
	@ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100 })
	limit?: number;

	@Type(() => Number)
	@IsInt()
	@IsOptional()
	@IsPositive()
	@Max(10_000)
	@ApiPropertyOptional({
		type: Number,
		description: 'Page number (1-based): page pagination with `totalCount`; `cursor` is ignored',
	})
	page?: number;
}
