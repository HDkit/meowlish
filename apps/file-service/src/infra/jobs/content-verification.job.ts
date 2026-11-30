import {
	FILE_VERIFICATION_QUEUE,
	SWEEP_BATCH_SIZE,
	SWEEP_EVERY_MS,
	SWEEP_MAX_AGE_MS,
	SWEEP_MIN_AGE_MS,
	SWEEP_PENDING_FILES_JOB,
	VERIFY_FILE_CONTENT_JOB,
	type VerifyFileContentJobData,
	verifyJobOptions,
} from '../../app/services/file-verification';
import { FileService, failedObjectKeys } from '../../app/services/file.service';
import {
	GENERATE_IMAGE_VARIANTS_JOB,
	type GenerateImageVariantsJobData,
	IMAGE_VARIANTS_QUEUE,
	VARIANT_SOURCE_MIME_TYPES,
	VARIANT_WIDTHS,
	imageVariantsJobOptions,
	variantKey,
} from '../../app/services/image-variants';
import { CONTENT_SIGNATURE_BYTES, matchesDeclaredType } from '../../domain/content-signature';
import {
	type IFileRepository,
	IFileRepositoryToken,
} from '../../domain/repositories/file.repository';
import { FileContentStatus } from '../../enums/file-content-status.enum';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { AppLoggerService } from '@server/logger';
import { type ThreadedJob, type ThreadedJobHandler, validatePayload } from '@server/utils';
import { Queue } from 'bullmq';
import { IsString } from 'class-validator';
import { Client } from 'minio';
import { MINIO_CONNECTION } from 'nestjs-minio';
import { type Readable } from 'stream';

class VerifyFileContentJob implements VerifyFileContentJobData {
	@IsString()
	fileId!: string;
}

/**
 * Checks that an upload's bytes are what its declared MIME type says (magic bytes), before
 * anything serves or processes it. A match marks the file VERIFIED (its URL is served from then
 * on) and queues its image variants; a mismatch marks it REJECTED and deletes the object.
 * Runs in a worker thread (`verification-worker.ts`, queue `file-verification`).
 */
@Injectable()
export class ContentVerificationWorker implements ThreadedJobHandler {
	constructor(
		@Inject(IFileRepositoryToken) private readonly fileRepository: IFileRepository,
		@Inject(MINIO_CONNECTION) private readonly minioClient: Client,
		@InjectQueue(FILE_VERIFICATION_QUEUE)
		private readonly verificationQueue: Queue<VerifyFileContentJobData>,
		@InjectQueue(IMAGE_VARIANTS_QUEUE)
		private readonly variantsQueue: Queue<GenerateImageVariantsJobData>,
		private readonly logger: AppLoggerService,
	) {}

	async process(job: ThreadedJob): Promise<void> {
		if (job.name === SWEEP_PENDING_FILES_JOB) return await this.sweep();
		if (job.name !== VERIFY_FILE_CONTENT_JOB) return;
		const { fileId } = await validatePayload(VerifyFileContentJob, job.data);
		await this.verify(fileId);
	}

	async verify(fileId: string): Promise<void> {
		const file = await this.fileRepository.findForProcessing(fileId);
		if (!file) return;
		const bucket = file.isPublic ? FileService.PUBLIC_BUCKET : FileService.PRIVATE_BUCKET;
		if (file.contentStatus === FileContentStatus.Rejected) {
			// a retry after the delete failed: finish it
			await this.removeAll(bucket, file.id);
			return;
		}
		if (file.contentStatus !== FileContentStatus.Pending) return;

		const head = await this.readHead(bucket, file.id);
		// not uploaded (yet): the sweep looks again while the upload URL can still be used
		if (!head) return;

		if (!matchesDeclaredType(file.mimeType, head)) {
			// REJECTED first, so nothing serves the object while it is being deleted
			if (await this.fileRepository.settleContentStatus(file.id, FileContentStatus.Rejected)) {
				this.logger.warn(
					`File ${file.id} is not the ${file.mimeType} it was uploaded as; rejected and deleted`,
				);
			}
			await this.removeAll(bucket, file.id);
			return;
		}

		const verified = await this.fileRepository.settleContentStatus(
			file.id,
			FileContentStatus.Verified,
		);
		if (verified && VARIANT_SOURCE_MIME_TYPES.includes(file.mimeType)) {
			await this.variantsQueue.add(
				GENERATE_IMAGE_VARIANTS_JOB,
				{ fileId: file.id },
				imageVariantsJobOptions(file.id),
			);
		}
	}

	/** Re-queues pending uploads no notification reported (lost event, or no MinIO target). */
	async sweep(now = new Date()): Promise<void> {
		const ids = await this.fileRepository.findPendingIds(
			new Date(now.getTime() - SWEEP_MAX_AGE_MS),
			new Date(now.getTime() - SWEEP_MIN_AGE_MS),
			SWEEP_BATCH_SIZE,
		);
		for (const id of ids) {
			await this.verificationQueue.add(
				VERIFY_FILE_CONTENT_JOB,
				{ fileId: id },
				verifyJobOptions(id),
			);
		}
	}

	/** The object's first bytes, or undefined if it doesn't exist. */
	private async readHead(bucket: string, key: string): Promise<Buffer | undefined> {
		let stream: Readable;
		try {
			stream = await this.minioClient.getPartialObject(bucket, key, 0, CONTENT_SIGNATURE_BYTES);
		} catch (err: unknown) {
			if (isNoSuchKey(err)) return undefined;
			throw err;
		}
		const chunks: Buffer[] = [];
		for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
		return Buffer.concat(chunks);
	}

	/** Deletes the object and any variant key (a rejected file never gets variants, but be sure). */
	private async removeAll(bucket: string, id: string): Promise<void> {
		const results = await this.minioClient.removeObjects(bucket, [
			id,
			...VARIANT_WIDTHS.map(w => variantKey(id, w)),
		]);
		const failed = failedObjectKeys(results);
		// throw so BullMQ retries; the row is already REJECTED, so nothing serves the object meanwhile
		if (failed.length > 0)
			throw new Error(`Could not delete rejected file objects: ${failed.join(', ')}`);
	}
}

/** Adds the repeatable sweep of pending uploads to the verification queue. */
@Injectable()
export class PendingFilesSweepScheduler implements OnModuleInit {
	constructor(
		@InjectQueue(FILE_VERIFICATION_QUEUE)
		private readonly queue: Queue,
	) {}

	async onModuleInit() {
		await this.queue.add(
			SWEEP_PENDING_FILES_JOB,
			{},
			{ jobId: SWEEP_PENDING_FILES_JOB, repeat: { every: SWEEP_EVERY_MS } },
		);
	}
}

function isNoSuchKey(err: unknown): boolean {
	return typeof err === 'object' && err !== null && 'code' in err && err.code === 'NoSuchKey';
}
