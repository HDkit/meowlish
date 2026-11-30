/**
 * One-off: queue resized variants for images uploaded before file-service made them.
 *
 *   pnpm exec nx run file-service:backfill-image-variants              # queue them all
 *   pnpm exec nx run file-service:backfill-image-variants -- --dry-run # only count
 *   pnpm exec nx run file-service:backfill-image-variants -- --limit 100
 *
 * Reads the same env as the app (apps/file-service/.env fills in what the environment doesn't
 * set; POSTGRES_URL wins over POSTGRES_*). The running file-service processes the jobs, so it
 * must be up. Only VERIFIED images are queued (unchecked uploads wait for the verification worker).
 * Images it has processed have `width` set (even when too small for any copy), so a
 * re-run only queues what is still missing.
 */
import {
	IMAGE_VARIANTS_QUEUE,
	VARIANT_SOURCE_MIME_TYPES,
} from '../src/app/services/image-variants';
import { backfillImageVariants } from '../src/app/services/image-variants-backfill';
import { config } from '../src/configs/config';
import { FileContentStatus } from '../src/enums/file-content-status.enum';
import { PrismaClient } from '@prisma-client/file';
import { resolveDatabaseUrl } from '@server/database';
import { Queue } from 'bullmq';
import { existsSync } from 'fs';
import { join } from 'path';

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitArg = args.indexOf('--limit');
const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : undefined;
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
	throw new Error('--limit takes a positive whole number');
}

async function main(): Promise<void> {
	const env = config();
	const prisma = new PrismaClient({ datasourceUrl: resolveDatabaseUrl() });
	const queue = new Queue(IMAGE_VARIANTS_QUEUE, {
		connection: { host: env.redis.host, port: env.redis.port },
	});
	try {
		const queued = await backfillImageVariants(
			{
				findUnprocessedImageIds: async (afterId, take) =>
					(
						await prisma.file.findMany({
							where: {
								mimeType: { in: [...VARIANT_SOURCE_MIME_TYPES] },
								contentStatus: FileContentStatus.Verified,
								width: null,
								...(afterId ? { id: { gt: afterId } } : {}),
							},
							orderBy: { id: 'asc' },
							take: take,
							select: { id: true },
						})
					).map(f => f.id),
			},
			queue,
			{ dryRun: dryRun, limit: limit },
		);
		console.warn(
			dryRun ?
				`${queued} image(s) have no variants yet (dry run, nothing queued)`
			:	`Queued variants for ${queued} image(s) on '${IMAGE_VARIANTS_QUEUE}'`,
		);
	} finally {
		await queue.close();
		await prisma.$disconnect();
	}
}

main().catch((err: unknown) => {
	console.error(err);
	process.exitCode = 1;
});
