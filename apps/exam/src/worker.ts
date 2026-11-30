import { FilesRemovedPublisher } from './app/events/publishers/files-removed.publisher';
import { WorkerModule } from './worker.module';
import { threadedJobProcessor } from '@server/utils';
import 'reflect-metadata';

// BullMQ processor file for the 'exam' queue, run in a worker thread (see `exam.module.ts`).
export default threadedJobProcessor(WorkerModule, FilesRemovedPublisher);
