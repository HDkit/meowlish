import { INestApplicationContext, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppLoggerService } from '@server/logger';

/** The part of a BullMQ (sandboxed) job a threaded handler reads. */
export interface ThreadedJob {
	name: string;
}

export interface ThreadedJobHandler {
	process(job: ThreadedJob): Promise<void>;
}

/**
 * Builds the default export of a BullMQ processor file run in a worker thread
 * (`registerQueue({ processors: [{ path, useWorkerThreads: true }] })`). The thread has no access
 * to the main app's DI container, so the first job boots a Nest application context from `module`
 * (which should hold only what the job needs) and later jobs on the same thread reuse it.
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
