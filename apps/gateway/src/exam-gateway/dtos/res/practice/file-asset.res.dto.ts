import { ApiProperty } from '@nestjs/swagger';
import { ImageVariantDto } from '@server/utils';
import { Expose, Type } from 'class-transformer';

export class FileAssetDto {
	@Expose()
	@ApiProperty()
	url!: string;

	@Expose()
	@Type(() => ImageVariantDto)
	@ApiProperty({
		type: () => [ImageVariantDto],
		description: 'Resized WebP copies of an image, narrowest first; empty for other files',
	})
	variants!: ImageVariantDto[];
}
