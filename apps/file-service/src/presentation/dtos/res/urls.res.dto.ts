import { file } from '@server/generated';
import { Expose, Type } from 'class-transformer';

export class ImageVariantDto implements file.ImageVariant {
	@Expose()
	width!: number;

	@Expose()
	url!: string;
}

export class ImageVariantsDto implements file.ImageVariants {
	@Expose()
	@Type(() => ImageVariantDto)
	items!: ImageVariantDto[];
}

export class UrlsDto implements file.UrlsDto {
	@Expose()
	urls!: Record<string, string>;

	@Expose()
	variants!: Record<string, ImageVariantsDto>;
}
