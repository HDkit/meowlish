import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ImageVariantDto } from '@server/utils';
import { Expose, Type } from 'class-transformer';

export class FlashCardDto {
	@Expose()
	@ApiProperty()
	id!: string;

	@Expose()
	@ApiProperty()
	word!: string;

	@Expose()
	@ApiProperty()
	definition!: string;

	@Expose()
	@ApiPropertyOptional({
		description:
			"URL to show: the image file's URL when the card has one (imageFileId), else the image URL of a card from before image uploads.",
	})
	image?: string;

	@Expose()
	@ApiPropertyOptional({ description: 'The image file (file-service id), if the card has one' })
	imageFileId?: string;

	@Expose()
	@Type(() => ImageVariantDto)
	@ApiPropertyOptional({
		type: () => [ImageVariantDto],
		description: 'Resized copies of the image file, narrowest first; use as srcset',
	})
	imageVariants?: ImageVariantDto[];

	@Expose()
	@ApiPropertyOptional()
	partOfSpeech?: string;

	@Expose()
	@ApiPropertyOptional()
	pronunciation?: string;

	@Expose()
	@ApiProperty({ type: [String] })
	examples!: string[];

	@Expose()
	@ApiPropertyOptional()
	notes?: string;

	@Expose()
	@ApiProperty()
	authorId!: string;

	@Expose()
	@ApiProperty({ type: [String] })
	tags!: string[];

	@Expose()
	@ApiPropertyOptional({
		description:
			'0-based place in its list, set by "add a card to a list". Absent for cards never placed: those come first in a list, newest first, then placed cards by position.',
	})
	position?: number;

	@Expose()
	@ApiProperty({ type: String, format: 'date-time' })
	createdAt!: Date;

	@Expose()
	@ApiProperty({ type: String, format: 'date-time' })
	updatedAt!: Date;
}

export class ListFlashCardsDto {
	@Expose()
	@Type(() => FlashCardDto)
	@ApiProperty({ type: () => [FlashCardDto] })
	flashCards!: FlashCardDto[];

	@Expose()
	@ApiProperty({ type: Number })
	totalCount!: number;
}
