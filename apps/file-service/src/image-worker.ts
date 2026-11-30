import { ImageWorkerModule } from './image-worker.module';
import { ImageVariantsWorker } from './infra/jobs/image-variants.job';
import { threadedJobProcessor } from '@server/utils';
import 'reflect-metadata';

// BullMQ processor file for the 'image-variants' queue, run in a forked child process
// (see `file.module.ts`), so image decoding can't stall or crash the gRPC server.
export default threadedJobProcessor(ImageWorkerModule, ImageVariantsWorker);
