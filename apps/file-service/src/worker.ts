import { OrphanCleanupWorker } from './infra/jobs/orphan-cleanup.job';
import { WorkerModule } from './worker.module';
import { threadedJobProcessor } from '@server/utils';
import 'reflect-metadata';

// BullMQ processor file for the 'file' queue, run in a worker thread (see `file.module.ts`).
export default threadedJobProcessor(WorkerModule, OrphanCleanupWorker);
