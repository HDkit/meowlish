import {
	type IFileRepository,
	IFileRepositoryToken,
} from '../../../domain/repositories/file.repository';
import { FileService } from '../../services/file.service';
import {
	GENERATE_IMAGE_VARIANTS_JOB,
	type GenerateImageVariantsJobData,
	IMAGE_VARIANTS_QUEUE,
	VARIANT_SOURCE_MIME_TYPES,
} from '../../services/image-variants';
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

export const IMAGE_UPLOADED_QUEUE = defineConsumerQueue('file.events.minio.object-created');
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
 * Queues the resizing of every image a browser uploads. MinIO publishes the upload straight to
 * RabbitMQ (no outbox envelope, so no inbox claim); the handler is idempotent instead: the BullMQ
 * job id dedupes queued jobs, and files that already have variants are skipped.
 */
@Injectable()
export class ImageUploadedHandler {
	constructor(
		@Inject(IFileRepositoryToken) private readonly fileRepository: IFileRepository,
		@InjectQueue(IMAGE_VARIANTS_QUEUE) private readonly queue: Queue<GenerateImageVariantsJobData>,
	) {}

	@UseFilters(GlobalRmqExceptionFilter)
	@UseCls()
	@RabbitSubscribe({
		connection: 'sub',
		exchange: 'eventbus',
		routingKey: MINIO_OBJECT_CREATED_ROUTING_KEY,
		...IMAGE_UPLOADED_QUEUE.subscribe,
	})
	@Transactional()
	async handle(@RabbitPayload() message: unknown): Promise<void> {
		const event = await validatePayload(MinioObjectCreatedEvent, message);
		for (const record of event.Records) {
			const bucket = record.s3.bucket.name;
			// keys arrive URL-encoded; file ids are uuids, and variants (`<id>/w…`) never match
			const key = decodeURIComponent(record.s3.object.key);
			if (!UUID.test(key)) continue;
			const file = await this.fileRepository.findVariantSource(key);
			if (!file || file.variantWidths.length > 0) continue;
			if (!VARIANT_SOURCE_MIME_TYPES.includes(file.mimeType)) continue;
			const expectedBucket = file.isPublic ? FileService.PUBLIC_BUCKET : FileService.PRIVATE_BUCKET;
			if (bucket !== expectedBucket) continue;
			await this.queue.add(
				GENERATE_IMAGE_VARIANTS_JOB,
				{ fileId: file.id },
				{
					jobId: `variants-${file.id}`,
					attempts: 3,
					backoff: { type: 'exponential', delay: 5_000 },
					removeOnComplete: true,
					removeOnFail: { count: 1000 },
				},
			);
		}
	}
}
