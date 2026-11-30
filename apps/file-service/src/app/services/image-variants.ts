import { type JobsOptions } from 'bullmq';

/** Widths (px) of the resized copies made for uploaded images. Never wider than the original. */
export const VARIANT_WIDTHS = [320, 640, 1280] as const;

/** Image types that get resized copies; others are only ever served as uploaded. */
export const VARIANT_SOURCE_MIME_TYPES: readonly string[] = ['image/jpeg', 'image/png'];

export const VARIANT_CONTENT_TYPE = 'image/webp';

/** Object key of a file's resized copy, in the same bucket as the original (key = file id). */
export const variantKey = (fileId: string, width: number): string => `${fileId}/w${width}.webp`;

/** Prefix under which all of a file's variants live. */
export const variantPrefix = (fileId: string): string => `${fileId}/`;

/** BullMQ queue whose jobs run in a forked child process (`image-worker.ts`). */
export const IMAGE_VARIANTS_QUEUE = 'image-variants';
export const GENERATE_IMAGE_VARIANTS_JOB = 'generate-image-variants';

export interface GenerateImageVariantsJobData {
	fileId: string;
}

/**
 * BullMQ options for a file's variants job: the job id dedupes it (a redelivered upload event or a
 * re-run backfill doesn't queue it twice), and storage hiccups are retried.
 */
export const imageVariantsJobOptions = (fileId: string): JobsOptions => ({
	jobId: `variants-${fileId}`,
	attempts: 3,
	backoff: { type: 'exponential', delay: 5_000 },
	removeOnComplete: true,
	removeOnFail: { count: 1000 },
});
