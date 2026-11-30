import {
	GENERATE_IMAGE_VARIANTS_JOB,
	type GenerateImageVariantsJobData,
	imageVariantsJobOptions,
} from './image-variants';

/** Where the backfill finds images that were never processed (uploaded before variants existed). */
export interface UnprocessedImageSource {
	/** Ids of JPEG/PNG files never processed, ordered by id, after `afterId`, at most `limit`. */
	findUnprocessedImageIds(afterId: string | undefined, limit: number): Promise<string[]>;
}

export interface BackfillOptions {
	/** Only count what would be queued. */
	dryRun?: boolean;
	/** Stop after queueing this many files. */
	limit?: number;
	batchSize?: number;
}

/**
 * Queues `generate-image-variants` for every image that has none yet, in id order, a batch at a
 * time. The jobs run in file-service's forked image workers like the ones queued on upload, and
 * are deduped by job id, so the backfill can be stopped and re-run. Returns how many files were
 * queued (or would be, on a dry run).
 */
export async function backfillImageVariants(
	source: UnprocessedImageSource,
	queue: {
		add(name: string, data: GenerateImageVariantsJobData, opts: object): Promise<unknown>;
	},
	options: BackfillOptions = {},
): Promise<number> {
	const batchSize = options.batchSize ?? 500;
	const limit = options.limit ?? Infinity;
	let queued = 0;
	let afterId: string | undefined;
	while (queued < limit) {
		const ids = await source.findUnprocessedImageIds(afterId, Math.min(batchSize, limit - queued));
		if (ids.length === 0) break;
		if (!options.dryRun) {
			for (const id of ids) {
				await queue.add(GENERATE_IMAGE_VARIANTS_JOB, { fileId: id }, imageVariantsJobOptions(id));
			}
		}
		queued += ids.length;
		afterId = ids[ids.length - 1];
	}
	return queued;
}
