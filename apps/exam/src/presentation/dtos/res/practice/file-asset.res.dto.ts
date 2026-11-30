import { exam } from '@server/generated';
import { ImageVariantDto } from '@server/utils';
import { Expose, Type } from 'class-transformer';

export class FileAssetDto implements exam.FileAsset {
	@Expose()
	url!: string;

	@Expose()
	@Type(() => ImageVariantDto)
	variants!: ImageVariantDto[];
}
