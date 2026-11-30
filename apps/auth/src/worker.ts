import { FilesRemovedPublisher } from './app/events/publisher/files-removed.publisher';
import { WorkerModule } from './worker.module';
import { threadedJobProcessor } from '@server/utils';
import 'reflect-metadata';

// BullMQ processor file for the 'auth' queue, run in a worker thread (see `auth.module.ts`).
export default threadedJobProcessor(WorkerModule, FilesRemovedPublisher);
