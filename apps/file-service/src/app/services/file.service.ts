import { IEnvVars } from '../../configs/config';
import {
	type IFileRepository,
	IFileRepositoryToken,
	type StoredFile,
} from '../../domain/repositories/file.repository';
import { FileMetadata } from '../../types/file-metadata.type';
import { VARIANT_WIDTHS, variantKey } from './image-variants';
import { BadRequestException, Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, NotificationConfig, ObjectCreatedPost, PostPolicy, QueueConfig } from 'minio';
import { MINIO_CONNECTION } from 'nestjs-minio';

export interface FileUrls {
	urls: Record<string, string>;
	/** Resized copies per file id, narrowest first. Files with none are left out. */
	variants: Record<string, { width: number; url: string }[]>;
}

@Injectable()
export class FileService implements OnModuleInit {
	private readonly logger = new Logger(FileService.name);
	static readonly PUBLIC_BUCKET = 'public';
	static readonly PRIVATE_BUCKET = 'private';
	private readonly MINIO_PUBLIC_BUCKET_NAME = FileService.PUBLIC_BUCKET;
	private readonly MINIO_PRIVATE_BUCKET_NAME = FileService.PRIVATE_BUCKET;
	/** Private download URLs (originals and variants) expire after this long. */
	private readonly DOWNLOAD_URL_EXPIRY_SECONDS = 60 * 5;
	/** Upload URLs are short-lived: long enough to start a transfer, too short to hoard. */
	static readonly UPLOAD_URL_EXPIRY_SECONDS = 15 * 60;
	private readonly MAX_FILE_SIZE = 10 * 1024 * 1024;
	private readonly ALLOWED_MIME_TYPES = [
		'image/jpeg',
		'image/png',
		'application/pdf',
		'video/mp4',
		'audio/mpeg',
	];

	/**
	 * Client used only to sign URLs handed to browsers. A presigned URL's signature
	 * covers its host, so it must be signed for the address the browser will use
	 * (MINIO_PUBLIC_URL), not the internal one (e.g. `min-io` inside docker).
	 * Signing is local; the fixed region avoids a region lookup request.
	 */
	private readonly signingClient: Client;

	constructor(
		@Inject(MINIO_CONNECTION) private readonly minioClient: Client,
		@Inject(IFileRepositoryToken) private readonly fileRepository: IFileRepository,
		private readonly configService: ConfigService<IEnvVars>,
	) {
		this.signingClient = this.createSigningClient();
	}

	private createSigningClient(): Client {
		const minioEnvs = this.configService.getOrThrow('objStorage', { infer: true });
		if (!minioEnvs.publicUrl) return this.minioClient;

		const url = new URL(minioEnvs.publicUrl);
		const useSSL = url.protocol === 'https:';
		return new Client({
			endPoint: url.hostname,
			port:
				url.port ? Number(url.port)
				: useSSL ? 443
				: 80,
			useSSL: useSSL,
			accessKey: minioEnvs.user,
			secretKey: minioEnvs.password,
			region: 'us-east-1',
		});
	}

	async onModuleInit() {
		// PUBLIC BUCKET
		try {
			await this.minioClient.makeBucket(this.MINIO_PUBLIC_BUCKET_NAME);
		} catch (err: unknown) {
			if (
				typeof err === 'object' &&
				err !== null &&
				'code' in err &&
				((err as { code: string }).code === 'BucketAlreadyOwnedByYou' ||
					(err as { code: string }).code === 'BucketAlreadyExists')
			) {
				// bucket already exists, safe to ignore
			} else {
				throw err;
			}
		}

		// PRIVATE BUCKET
		try {
			await this.minioClient.makeBucket(this.MINIO_PRIVATE_BUCKET_NAME);
		} catch (err: unknown) {
			if (
				typeof err === 'object' &&
				err !== null &&
				'code' in err &&
				((err as { code: string }).code === 'BucketAlreadyOwnedByYou' ||
					(err as { code: string }).code === 'BucketAlreadyExists')
			) {
				// ignore
			} else {
				throw err;
			}
		}

		const publicReadPolicy = {
			Version: '2012-10-17',
			Statement: [
				{
					Effect: 'Allow',
					Principal: { AWS: ['*'] }, // everyone
					Action: ['s3:GetObject'], // only allow reading objects
					Resource: [`arn:aws:s3:::${this.MINIO_PUBLIC_BUCKET_NAME}/*`], // all objects in bucket
				},
			],
		};

		await this.minioClient.setBucketPolicy(
			this.MINIO_PUBLIC_BUCKET_NAME,
			JSON.stringify(publicReadPolicy),
		);

		await this.subscribeToUploads();
	}

	/**
	 * Asks MinIO to publish browser uploads (presigned POSTs) to RabbitMQ, where
	 * `ImageUploadedHandler` queues their variants. Only `Post`: the variants themselves are written
	 * with PUT, so they don't trigger another event. Without `MINIO_NOTIFY_ARN` (or if MinIO lacks
	 * that target) no variants are made and originals are served as before.
	 */
	private async subscribeToUploads(): Promise<void> {
		const arn = this.configService.get('objStorage', { infer: true })?.notifyArn;
		if (!arn) return;
		for (const bucket of [this.MINIO_PUBLIC_BUCKET_NAME, this.MINIO_PRIVATE_BUCKET_NAME]) {
			const queue = new QueueConfig(arn);
			queue.addEvent(ObjectCreatedPost);
			const notification = new NotificationConfig();
			notification.add(queue);
			try {
				await this.minioClient.setBucketNotification(bucket, notification);
			} catch (err: unknown) {
				this.logger.error(
					`Could not subscribe bucket ${bucket} to ${arn}; image variants won't be generated: ${String(err)}`,
				);
			}
		}
	}

	async getPresignedUrl(
		fileMetadata: FileMetadata,
		isPublic: boolean,
		uploadedBy: string,
	): Promise<{
		id: string;
		uploadUrl: string;
		formData: Record<string, string>;
		fileName: string;
	}> {
		if (!Number.isInteger(fileMetadata.fileSize) || fileMetadata.fileSize < 1) {
			throw new BadRequestException('File size must be a positive whole number of bytes.');
		}

		if (fileMetadata.fileSize > this.MAX_FILE_SIZE) {
			throw new BadRequestException(`File is too large. Maximum allowed size is 10MB.`);
		}

		if (!this.ALLOWED_MIME_TYPES.includes(fileMetadata.contentType)) {
			throw new BadRequestException(
				`Invalid file type. Allowed types: ${this.ALLOWED_MIME_TYPES.join(', ')}`,
			);
		}

		// The object key is the id of a brand-new row (server-generated uuid), so a presign can
		// never target an existing, possibly already reviewed, object.
		const id = await this.fileRepository.create(fileMetadata, isPublic, uploadedBy);

		// Create POST policy
		const policy = new PostPolicy();
		policy.setBucket(isPublic ? this.MINIO_PUBLIC_BUCKET_NAME : this.MINIO_PRIVATE_BUCKET_NAME);
		policy.setKey(id);
		policy.setExpires(new Date(Date.now() + FileService.UPLOAD_URL_EXPIRY_SECONDS * 1000));
		policy.setContentLengthRange(1, fileMetadata.fileSize);
		// TODO: Find a way to actually enforce contentType with signed url
		// DOES NOT ACTUALLY VALIDATE THE OBJECT CONTENT TYPE, JUST THE HEADER. CLIENT MUST PARSE CAREFULLY IG CUZ I DO NOT HAVE TIME FOR THIS YET
		policy.setContentType(fileMetadata.contentType);

		// Generate presigned POST
		const presigned = await this.signingClient.presignedPostPolicy(policy);

		return {
			id: id,
			uploadUrl: presigned.postURL,
			formData: presigned.formData,
			fileName: fileMetadata.fileName,
		};
	}

	/**
	 * Deletes the files' objects from their buckets: the original, the recorded variants, and every
	 * variant key the current widths could have produced (a job that failed after writing some of
	 * them never recorded them; deleting a missing key is not an error). Returns the ids whose
	 * objects are all gone; a file with any key the storage refused to delete is left out, so its
	 * row is kept and the whole file is retried later (no variant outlives its row).
	 */
	async removeObjects(files: StoredFile[]): Promise<string[]> {
		const failed = new Set<string>();
		const grouped = Object.groupBy(files, f => (f.isPublic ? 'public' : 'private'));
		for (const [bucket, group] of [
			[this.MINIO_PUBLIC_BUCKET_NAME, grouped.public],
			[this.MINIO_PRIVATE_BUCKET_NAME, grouped.private],
		] as const) {
			if (!group?.length) continue;
			const owner = new Map<string, string>();
			for (const f of group) {
				owner.set(f.id, f.id);
				for (const width of new Set([...f.variantWidths, ...VARIANT_WIDTHS]))
					owner.set(variantKey(f.id, width), f.id);
			}
			const results = await this.minioClient.removeObjects(bucket, [...owner.keys()]);
			for (const key of failedObjectKeys(results)) failed.add(owner.get(key) ?? key);
		}
		return files.map(f => f.id).filter(id => !failed.has(id));
	}

	/**
	 * URLs the browser can load, per file id: the original in `urls` and, for processed images,
	 * the resized copies in `variants`. Unknown ids are left out of both. Public files get plain
	 * URLs; private ones are presigned (every variant separately) for 5 minutes.
	 */
	async getFilesUrls(ids: string[]): Promise<FileUrls> {
		const minioEnvs = this.configService.getOrThrow('objStorage', { infer: true });
		const env = this.configService.getOrThrow('env', { infer: true });
		// Absolute URL (scheme included) so browsers don't treat it as a relative path.
		const publicBase = (
			minioEnvs.publicUrl ??
			`${(minioEnvs.useSSL ?? env === 'production') ? 'https' : 'http'}://${minioEnvs.host}${minioEnvs.port ? `:${minioEnvs.port}` : ''}`
		).replace(/\/+$/, '');
		const urlOf = async (file: StoredFile, key: string): Promise<string> =>
			file.isPublic ?
				`${publicBase}/${this.MINIO_PUBLIC_BUCKET_NAME}/${key}`
			:	await this.signingClient.presignedGetObject(
					this.MINIO_PRIVATE_BUCKET_NAME,
					key,
					this.DOWNLOAD_URL_EXPIRY_SECONDS,
				);

		const files = await this.fileRepository.getFilesPravicySettings(ids);
		const result: FileUrls = { urls: {}, variants: {} };
		await Promise.all(
			files.map(async f => {
				result.urls[f.id] = await urlOf(f, f.id);
				if (f.variantWidths.length === 0) return;
				const widths = [...f.variantWidths].sort((a, b) => a - b);
				result.variants[f.id] = await Promise.all(
					widths.map(async width => ({
						width: width,
						url: await urlOf(f, variantKey(f.id, width)),
					})),
				);
			}),
		);
		return result;
	}

	/**
	 * Files not uploaded by `userId` are foreign: someone else's uploads, legacy/seeded/system
	 * files with no recorded uploader, and unknown ids. Callers refuse to attach foreign files.
	 */
	async checkFilesOwnedBy(
		fileIds: string[],
		userId: string,
	): Promise<{ ok: boolean; foreignIds: string[] }> {
		const ids = [...new Set(fileIds)];
		if (ids.length === 0) return { ok: true, foreignIds: [] };
		const owned = new Set(await this.fileRepository.findIdsUploadedBy(ids, userId));
		const foreignIds = ids.filter(id => !owned.has(id));
		return { ok: foreignIds.length === 0, foreignIds: foreignIds };
	}
}

/**
 * Keys of the `<Error>` entries of a DeleteObjects response. minio-js types each entry as
 * `{ Error }` but returns the error elements themselves, so accept both shapes.
 */
function failedObjectKeys(results: unknown[]): string[] {
	return results.flatMap(entry => {
		if (typeof entry !== 'object' || entry === null) return [];
		const error: unknown = 'Error' in entry ? entry.Error : entry;
		if (typeof error !== 'object' || error === null || !('Key' in error)) return [];
		return typeof error.Key === 'string' ? [error.Key] : [];
	});
}
