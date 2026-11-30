import { ContentVerificationWorker } from './infra/jobs/content-verification.job';
import { VerificationWorkerModule } from './verification-worker.module';
import { threadedJobProcessor } from '@server/utils';
import 'reflect-metadata';

// BullMQ processor file for the 'file-verification' queue, run in a worker thread (see
// `file.module.ts`): checks each upload's bytes before anything serves or processes it.
export default threadedJobProcessor(VerificationWorkerModule, ContentVerificationWorker);
