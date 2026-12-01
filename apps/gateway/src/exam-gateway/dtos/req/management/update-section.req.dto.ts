import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { exam } from '@server/generated';
import { ArrayUnique, IsArray, IsBoolean, IsOptional, IsString } from 'class-validator';

export class UpdateSectionDto implements Omit<
	exam.UpdateSectionDto,
	'id' | 'requesterId' | 'privileged' | 'name'
> {
	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	contentType?: string;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional()
	directive?: string;

	@IsOptional()
	@IsString()
	@ApiPropertyOptional({ type: String, nullable: true, description: '`null` clears it' })
	name?: string | null;

	@IsBoolean()
	@IsOptional()
	@ApiPropertyOptional({ deprecated: true, description: 'Send `"name": null` instead' })
	setNameNull?: boolean;

	@IsArray()
	@IsString({ each: true })
	@ApiProperty({
		description: 'Ids of tags (not names) to add to the section',
		type: [String],
	})
	@ArrayUnique()
	addTags: string[] = [];

	@IsArray()
	@IsString({ each: true })
	@ApiProperty({
		description: 'Ids of tags (not names) to remove from the section',
		type: [String],
	})
	@ArrayUnique()
	removeTags: string[] = [];

	@IsArray()
	@IsString({ each: true })
	@ApiProperty({ type: [String] })
	@ArrayUnique()
	addFiles: string[] = [];

	@IsArray()
	@IsString({ each: true })
	@ApiProperty({ type: [String] })
	@ArrayUnique()
	removeFiles: string[] = [];
}
