import {
	type IFileRepository,
	IFileRepositoryToken,
} from '../../../domain/repositories/file.repository';
import { FileContentStatus } from '../../../enums/file-content-status.enum';
import {
	FILE_VERIFICATION_QUEUE,
	VERIFY_FILE_CONTENT_JOB,
	type VerifyFileContentJobData,
	verifyJobOptions,
} from '../../services/file-verification';
import { FileService } from '../../services/file.service';
import { RabbitPayload, RabbitSubscribe } from '@golevelup/nestjs-rabbitmq';
import { Transactional } from '@nestjs-cls/transactional';
import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, UseFilters } from '@nestjs/common';
import { defineConsumerQueue } from '@server/messaging';
import { GlobalRmqExceptionFilter, validatePayload } from '@server/utils';
import { Queue } from 'bullmq';
import { Type } from 'class-transformer';
import { IsArray, IsString, ValidateNested } from 'class-validator';
import { UseCls } from 'nestjs-cls';

export const FILE_UPLOADED_QUEUE = defineConsumerQueue('file.events.minio.object-created');
/** Routing key MinIO's AMQP notification target publishes with (`MINIO_NOTIFY_AMQP_ROUTING_KEY`). */
export const MINIO_OBJECT_CREATED_ROUTING_KEY = 'minio.object.created';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class S3Bucket {
	@IsString()
	name!: string;
}

class S3Object {
	@IsString()
	key!: string;
}

class S3Entity {
	@Type(() => S3Bucket)
	@ValidateNested()
	bucket!: S3Bucket;

	@Type(() => S3Object)
	@ValidateNested()
	object!: S3Object;
}

class S3Record {
	@Type(() => S3Entity)
	@ValidateNested()
	s3!: S3Entity;
}

/** The parts of a MinIO (S3-format) bucket notification this consumer reads. */
class MinioObjectCreatedEvent {
	@Type(() => S3Record)
	@IsArray()
	@ValidateNested({ each: true })
	Records!: S3Record[];
}

/**
 * Queues the content check of every file a browser uploads: nothing serves or processes an upload
 * until `ContentVerificationWorker` has checked its bytes (images then get their variants). MinIO
 * publishes the upload straight to RabbitMQ (no outbox envelope, so no inbox claim); the handler is
 * idempotent instead: the BullMQ job id dedupes queued jobs, and settled files are skipped.
 */
@Injectable()
export class FileUploadedHandler {
	constructor(
		@Inject(IFileRepositoryToken) private readonly fileRepository: IFileRepository,
		@InjectQueue(FILE_VERIFICATION_QUEUE)
		private readonly queue: Queue<VerifyFileContentJobData>,
	) {}

	@UseFilters(GlobalRmqExceptionFilter)
	@UseCls()
	@RabbitSubscribe({
		connection: 'sub',
		exchange: 'eventbus',
		routingKey: MINIO_OBJECT_CREATED_ROUTING_KEY,
		...FILE_UPLOADED_QUEUE.subscribe,
	})
	@Transactional()
	async handle(@RabbitPayload() message: unknown): Promise<void> {
		const event = await validatePayload(MinioObjectCreatedEvent, message);
		for (const record of event.Records) {
			const bucket = record.s3.bucket.name;
			// keys arrive URL-encoded; file ids are uuids, and variants (`<id>/w…`) never match
			const key = decodeURIComponent(record.s3.object.key);
			if (!UUID.test(key)) continue;
			const file = await this.fileRepository.findForProcessing(key);
			if (!file || file.contentStatus !== FileContentStatus.Pending) continue;
			const expectedBucket = file.isPublic ? FileService.PUBLIC_BUCKET : FileService.PRIVATE_BUCKET;
			if (bucket !== expectedBucket) continue;
			await this.queue.add(VERIFY_FILE_CONTENT_JOB, { fileId: file.id }, verifyJobOptions(file.id));
		}
	}
}
