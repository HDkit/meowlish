import { type JobsOptions } from 'bullmq';

/** BullMQ queue whose jobs run in a worker thread (`verification-worker.ts`). */
export const FILE_VERIFICATION_QUEUE = 'file-verification';
export const VERIFY_FILE_CONTENT_JOB = 'verify-file-content';
/** Repeatable job that re-queues uploads whose notification never arrived (or no MinIO target). */
export const SWEEP_PENDING_FILES_JOB = 'sweep-pending-files';
export const SWEEP_EVERY_MS = 60_000;
/** Uploads untouched this long without a verdict are picked up by the sweep... */
export const SWEEP_MIN_AGE_MS = 30_000;
/** ...until this old (an upload URL is valid 15 min; older pending rows were never uploaded). */
export const SWEEP_MAX_AGE_MS = 60 * 60_000;
export const SWEEP_BATCH_SIZE = 200;

export interface VerifyFileContentJobData {
	fileId: string;
}

/** Deduped by file id; storage hiccups are retried. */
export const verifyJobOptions = (fileId: string): JobsOptions => ({
	jobId: `verify-${fileId}`,
	attempts: 3,
	backoff: { type: 'exponential', delay: 2_000 },
	removeOnComplete: true,
	removeOnFail: { count: 1000 },
});
