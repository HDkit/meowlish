import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { exam } from '@server/generated';
import {
	ArrayUnique,
	IsArray,
	IsBoolean,
	IsInt,
	IsOptional,
	IsPositive,
	IsString,
} from 'class-validator';

export class UpdateExamDto implements Omit<
	exam.UpdateExamDto,
	'id' | 'requesterId' | 'privileged' | 'description'
> {
	@IsOptional()
	@IsString()
	@ApiPropertyOptional({ type: String, nullable: true, description: '`null` clears it' })
	description?: string | null;

	@IsInt()
	@IsOptional()
	@IsPositive()
	@ApiPropertyOptional({ type: Number })
	duration?: number;

	@IsBoolean()
	@IsOptional()
	@ApiPropertyOptional({ deprecated: true, description: 'Send `"description": null` instead' })
	setDescriptionNull?: boolean;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	title?: string;

	@IsArray()
	@IsString({ each: true })
	@ApiProperty({
		description: 'Ids of tags (not names) to add to the exam',
		type: [String],
	})
	@ArrayUnique()
	addTags: string[] = [];

	@IsArray()
	@IsString({ each: true })
	@ApiProperty({
		description: 'Ids of tags (not names) to remove from the exam',
		type: [String],
	})
	@ArrayUnique()
	removeTags: string[] = [];
}
