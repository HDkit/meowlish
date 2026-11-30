import { FileService } from '../../app/services/file.service';
import {
	GENERATE_IMAGE_VARIANTS_JOB,
	type GenerateImageVariantsJobData,
	VARIANT_CONTENT_TYPE,
	VARIANT_SOURCE_MIME_TYPES,
	VARIANT_WIDTHS,
	variantKey,
} from '../../app/services/image-variants';
import {
	type IFileRepository,
	IFileRepositoryToken,
} from '../../domain/repositories/file.repository';
import { FileContentStatus } from '../../enums/file-content-status.enum';
import { Inject, Injectable } from '@nestjs/common';
import { AppLoggerService } from '@server/logger';
import { type ThreadedJob, type ThreadedJobHandler, validatePayload } from '@server/utils';
import { IsString } from 'class-validator';
import { Client } from 'minio';
import { MINIO_CONNECTION } from 'nestjs-minio';
import sharp from 'sharp';
import { type Readable } from 'stream';

/** Refuse to decode anything larger (decompression bombs); a 10 MB upload stays far below it. */
export const MAX_INPUT_PIXELS = 40_000_000;
const WEBP_QUALITY = 80;

// One libvips thread per job: the queue already runs jobs in parallel child processes.
sharp.concurrency(1);

class GenerateImageVariantsJob implements GenerateImageVariantsJobData {
	@IsString()
	fileId!: string;
}

/**
 * Makes the resized WebP copies of an uploaded image. Runs in a forked child process
 * (`image-worker.ts`, queue `image-variants`), away from the gRPC server: decoding is CPU- and
 * memory-heavy native code. Errors from storage or the database propagate so BullMQ retries
 * the job; a file that isn't a decodable image is logged and served as uploaded.
 */
@Injectable()
export class ImageVariantsWorker implements ThreadedJobHandler {
	constructor(
		@Inject(IFileRepositoryToken) private readonly fileRepository: IFileRepository,
		@Inject(MINIO_CONNECTION) private readonly minioClient: Client,
		private readonly logger: AppLoggerService,
	) {}

	async process(job: ThreadedJob): Promise<void> {
		if (job.name !== GENERATE_IMAGE_VARIANTS_JOB) return;
		const { fileId } = await validatePayload(GenerateImageVariantsJob, job.data);
		await this.generate(fileId);
	}

	async generate(fileId: string): Promise<void> {
		const file = await this.fileRepository.findForProcessing(fileId);
		// only files whose bytes were checked (`ContentVerificationWorker`), once
		if (!file || file.contentStatus !== FileContentStatus.Verified) return;
		if (file.variantWidths.length > 0) return;
		if (!VARIANT_SOURCE_MIME_TYPES.includes(file.mimeType)) return;
		const bucket = file.isPublic ? FileService.PUBLIC_BUCKET : FileService.PRIVATE_BUCKET;

		const original = await this.download(bucket, file.id);
		if (!original) {
			this.logger.warn(`No object for file ${file.id}; skipping its image variants`);
			return;
		}

		const resized = await this.resize(file.id, original);
		if (!resized) return;

		for (const variant of resized.variants) {
			await this.minioClient.putObject(
				bucket,
				variantKey(file.id, variant.width),
				variant.data,
				variant.data.length,
				{ 'Content-Type': VARIANT_CONTENT_TYPE },
			);
		}

		const widths = resized.variants.map(v => v.width);
		const saved = await this.fileRepository.setVariants(file.id, widths, resized.size);
		if (!saved && widths.length > 0) {
			// The row was deleted as an orphan while we worked: don't leave its copies behind.
			await this.minioClient.removeObjects(
				bucket,
				widths.map(w => variantKey(file.id, w)),
			);
		}
	}

	/** The original's bytes, or undefined if the browser never uploaded it. */
	private async download(bucket: string, key: string): Promise<Buffer | undefined> {
		let stream: Readable;
		try {
			stream = await this.minioClient.getObject(bucket, key);
		} catch (err: unknown) {
			if (isNoSuchKey(err)) return undefined;
			throw err;
		}
		const chunks: Buffer[] = [];
		for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
		return Buffer.concat(chunks);
	}

	/**
	 * Decodes the original once per width (never upscaling, honouring EXIF rotation). Returns
	 * undefined when it isn't a decodable image of a supported size; the original is then served
	 * as uploaded.
	 */
	private async resize(
		fileId: string,
		input: Buffer,
	): Promise<
		| { size: { width: number; height: number }; variants: { width: number; data: Buffer }[] }
		| undefined
	> {
		const load = () => sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
		try {
			const meta = await load().metadata();
			if (!meta.width || !meta.height) throw new Error('no dimensions');
			// EXIF orientations 5-8 rotate by 90°: the displayed image is the other way round.
			const rotated = (meta.orientation ?? 1) >= 5;
			const size = {
				width: rotated ? meta.height : meta.width,
				height: rotated ? meta.width : meta.height,
			};
			const variants: { width: number; data: Buffer }[] = [];
			for (const width of VARIANT_WIDTHS) {
				if (width >= size.width) continue;
				const data = await load()
					.rotate()
					.resize({ width: width })
					.webp({ quality: WEBP_QUALITY })
					.toBuffer();
				variants.push({ width: width, data: data });
			}
			return { size: size, variants: variants };
		} catch (err: unknown) {
			this.logger.warn(`File ${fileId} is not a decodable image, no variants: ${String(err)}`);
			return undefined;
		}
	}
}

function isNoSuchKey(err: unknown): boolean {
	return typeof err === 'object' && err !== null && 'code' in err && err.code === 'NoSuchKey';
}
