import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { exam } from '@server/generated';
import { SortDirection } from '@server/typing';
import { Type } from 'class-transformer';
import {
	IsDate,
	IsEnum,
	IsIn,
	IsInt,
	IsOptional,
	IsPositive,
	IsString,
	Max,
	ValidateNested,
} from 'class-validator';

class ManagementTimeRangeDto implements exam.FindExamsManagementDto_TimeRange {
	@Type(() => Date)
	@IsDate()
	@ApiProperty({ type: String, format: 'date-time' })
	from!: Date;

	@Type(() => Date)
	@IsDate()
	@ApiProperty({ type: String, format: 'date-time' })
	to!: Date;
}

class ManagementExamFilterOptionsDto implements exam.FindExamsManagementDto_FilterOption {
	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	createdBy?: string;

	@Type(() => ManagementTimeRangeDto)
	@IsOptional()
	@ValidateNested()
	@ApiPropertyOptional({ type: () => ManagementTimeRangeDto })
	createdTimeRange?: ManagementTimeRangeDto;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	status?: string;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	title?: string;

	@Type(() => ManagementTimeRangeDto)
	@IsOptional()
	@ValidateNested()
	@ApiPropertyOptional({ type: () => ManagementTimeRangeDto })
	updatedTimeRange?: ManagementTimeRangeDto;
}

class ManagementExamSortOptionsDto implements exam.FindExamsManagementDto_SortOption {
	@IsEnum(SortDirection)
	@ApiProperty({ enum: SortDirection })
	direction!: SortDirection;

	@IsIn(['updatedAt', 'createdAt'])
	@IsString()
	@ApiProperty({ enum: ['updatedAt', 'createdAt'] })
	key!: 'updatedAt' | 'createdAt';
}

const MAX_PAGE_LIMIT = 100;

export class FindExamsForManagentDto implements exam.FindExamsManagementDto {
	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	cursor?: string;

	@Type(() => ManagementExamFilterOptionsDto)
	@IsOptional()
	@ValidateNested()
	@ApiPropertyOptional({ type: () => ManagementExamFilterOptionsDto })
	filter?: ManagementExamFilterOptionsDto;

	@Type(() => Number)
	@IsInt()
	@IsOptional()
	@IsPositive()
	@Max(MAX_PAGE_LIMIT)
	@ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100 })
	limit?: number;

	@Type(() => ManagementExamSortOptionsDto)
	@IsOptional()
	@ValidateNested()
	@ApiPropertyOptional({ type: () => ManagementExamSortOptionsDto })
	sortBy?: ManagementExamSortOptionsDto;
}
