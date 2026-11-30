import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

/**
 * A resized copy of an uploaded image (made by file-service). Lists of these come narrowest
 * first; a browser picks one with `<img srcset="url 320w, url 640w, …" sizes="…">`.
 */
export class ImageVariantDto {
	@Expose()
	@ApiProperty({ description: 'Width in pixels', example: 640 })
	width!: number;

	@Expose()
	@ApiProperty({ description: 'URL of the WebP copy' })
	url!: string;
}
