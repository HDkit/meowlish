import { INestApplicationContext, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppLoggerService } from '@server/logger';

/** The part of a BullMQ (sandboxed) job a threaded handler reads. */
export interface ThreadedJob {
	name: string;
	/** The job's payload, as queued (untrusted shape: validate it). */
	data?: unknown;
}

export interface ThreadedJobHandler {
	process(job: ThreadedJob): Promise<void>;
}

/**
 * Builds the default export of a BullMQ sandboxed processor file, run either in a worker thread
 * (`registerQueue({ processors: [{ path, useWorkerThreads: true }] })`) or in a forked child
 * process (`useWorkerThreads: false`). Either way it has no access to the main app's DI container,
 * so the first job boots a Nest application context from `module` (which should hold only what the
 * job needs) and later jobs in the same thread or process reuse it.
 */
export const threadedJobProcessor = (
	module: Type,
	handler: Type<ThreadedJobHandler>,
): ((job: ThreadedJob) => Promise<void>) => {
	let context: Promise<INestApplicationContext> | undefined;
	const getContext = (): Promise<INestApplicationContext> =>
		(context ??= NestFactory.createApplicationContext(module, { bufferLogs: true })
			.then(app => {
				app.useLogger(app.get(AppLoggerService));
				return app;
			})
			.catch((e: unknown) => {
				// Let the next job retry the boot instead of failing on a cached rejection.
				context = undefined;
				throw e;
			}));

	return async job => {
		const app = await getContext();
		await app.get(handler).process(job);
	};
};
