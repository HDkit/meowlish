import { FileContentStatus } from '../../../enums/file-content-status.enum';
import { ContentVerificationWorker } from '../../../infra/jobs/content-verification.job';
import { Readable } from 'stream';

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const PDF_HEAD = Buffer.from('%PDF-1.4\n');

describe('ContentVerificationWorker', () => {
	type Row = { mimeType: string; isPublic: boolean; contentStatus: FileContentStatus };
	const setup = (
		options: { file?: Row | null; head?: Buffer | 'missing'; settled?: boolean } = {},
	) => {
		const file =
			options.file === undefined ?
				{ mimeType: 'image/png', isPublic: true, contentStatus: FileContentStatus.Pending }
			:	options.file;
		const head = options.head ?? PNG_HEAD;
		const repo = {
			findForProcessing: jest
				.fn()
				.mockResolvedValue(file && { id: 'f1', variantWidths: [], ...file }),
			settleContentStatus: jest.fn().mockResolvedValue(options.settled ?? true),
			findPendingIds: jest.fn().mockResolvedValue([]),
		};
		const minio = {
			getPartialObject: jest.fn(() =>
				head === 'missing' ?
					Promise.reject(Object.assign(new Error('nope'), { code: 'NoSuchKey' }))
				:	Promise.resolve(Readable.from([head])),
			),
			removeObjects: jest.fn().mockResolvedValue([]),
		};
		const verificationQueue = { add: jest.fn().mockResolvedValue(undefined) };
		const variantsQueue = { add: jest.fn().mockResolvedValue(undefined) };
		const logger = { warn: jest.fn() };
		const worker = new ContentVerificationWorker(
			repo as never,
			minio as never,
			verificationQueue as never,
			variantsQueue as never,
			logger as never,
		);
		return {
			worker: worker,
			repo: repo,
			minio: minio,
			verificationQueue: verificationQueue,
			variantsQueue: variantsQueue,
			logger: logger,
		};
	};

	it('reads only the first bytes of the object', async () => {
		const { worker, minio } = setup();
		await worker.verify('f1');
		expect(minio.getPartialObject).toHaveBeenCalledWith('public', 'f1', 0, 16);
	});

	it('verifies a genuine image and then queues its variants', async () => {
		const { worker, repo, variantsQueue, minio } = setup();
		await worker.process({ name: 'verify-file-content', data: { fileId: 'f1' } });
		expect(repo.settleContentStatus).toHaveBeenCalledWith('f1', FileContentStatus.Verified);
		expect(variantsQueue.add).toHaveBeenCalledWith(
			'generate-image-variants',
			{ fileId: 'f1' },
			expect.objectContaining({ jobId: 'variants-f1' }),
		);
		expect(minio.removeObjects).not.toHaveBeenCalled();
	});

	it('verifies a genuine non-image without queueing variants', async () => {
		const { worker, repo, variantsQueue } = setup({
			file: {
				mimeType: 'application/pdf',
				isPublic: false,
				contentStatus: FileContentStatus.Pending,
			},
			head: PDF_HEAD,
		});
		await worker.verify('f1');
		expect(repo.settleContentStatus).toHaveBeenCalledWith('f1', FileContentStatus.Verified);
		expect(variantsQueue.add).not.toHaveBeenCalled();
	});

	it('rejects a file whose bytes are not its declared type, then deletes it', async () => {
		const { worker, repo, minio, variantsQueue, logger } = setup({
			head: Buffer.from('<!doctype html>'),
		});
		await worker.verify('f1');
		expect(repo.settleContentStatus).toHaveBeenCalledWith('f1', FileContentStatus.Rejected);
		expect(minio.removeObjects).toHaveBeenCalledWith('public', [
			'f1',
			'f1/w320.webp',
			'f1/w640.webp',
			'f1/w1280.webp',
		]);
		expect(repo.settleContentStatus.mock.invocationCallOrder[0]).toBeLessThan(
			minio.removeObjects.mock.invocationCallOrder[0],
		);
		expect(variantsQueue.add).not.toHaveBeenCalled();
		expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('f1'));
	});

	it('throws when the rejected object could not be deleted, so the job is retried', async () => {
		const { worker, minio } = setup({ head: Buffer.from('nope') });
		minio.removeObjects.mockResolvedValueOnce([{ Code: 'InternalError', Key: 'f1' }]);
		await expect(worker.verify('f1')).rejects.toThrow('f1');
	});

	it('finishes deleting a file already rejected (a retry)', async () => {
		const { worker, minio, repo } = setup({
			file: { mimeType: 'image/png', isPublic: true, contentStatus: FileContentStatus.Rejected },
		});
		await worker.verify('f1');
		expect(minio.removeObjects).toHaveBeenCalled();
		expect(minio.getPartialObject).not.toHaveBeenCalled();
		expect(repo.settleContentStatus).not.toHaveBeenCalled();
	});

	it('leaves a file pending when it was not uploaded yet', async () => {
		const { worker, repo } = setup({ head: 'missing' });
		await worker.verify('f1');
		expect(repo.settleContentStatus).not.toHaveBeenCalled();
	});

	it.each([
		['an unknown file', null],
		[
			'an already verified file',
			{ mimeType: 'image/png', isPublic: true, contentStatus: FileContentStatus.Verified },
		],
	])('does nothing for %s', async (_name, file) => {
		const { worker, minio } = setup({ file: file });
		await worker.verify('f1');
		expect(minio.getPartialObject).not.toHaveBeenCalled();
		expect(minio.removeObjects).not.toHaveBeenCalled();
	});

	it('does not queue variants twice when another job settled the file first', async () => {
		const { worker, variantsQueue } = setup({ settled: false });
		await worker.verify('f1');
		expect(variantsQueue.add).not.toHaveBeenCalled();
	});

	it('propagates storage errors so BullMQ retries', async () => {
		const { worker, minio } = setup();
		minio.getPartialObject.mockRejectedValueOnce(new Error('minio down'));
		await expect(worker.verify('f1')).rejects.toThrow('minio down');
	});

	it('sweeps pending uploads 30 s to 1 h old back into the queue', async () => {
		const { worker, repo, verificationQueue } = setup();
		repo.findPendingIds.mockResolvedValueOnce(['a', 'b']);
		const now = new Date('2026-12-01T12:00:00Z');
		await worker.process({ name: 'sweep-pending-files' });
		await worker.sweep(now);
		expect(repo.findPendingIds).toHaveBeenLastCalledWith(
			new Date('2026-12-01T11:00:00Z'),
			new Date('2026-12-01T11:59:30Z'),
			200,
		);
		expect(verificationQueue.add).toHaveBeenCalledWith(
			'verify-file-content',
			{ fileId: 'a' },
			expect.objectContaining({ jobId: 'verify-a' }),
		);
	});

	it('ignores other job names and rejects a job without a file id', async () => {
		const { worker, repo } = setup();
		await worker.process({ name: 'something-else', data: { fileId: 'f1' } });
		expect(repo.findForProcessing).not.toHaveBeenCalled();
		await expect(worker.process({ name: 'verify-file-content', data: {} })).rejects.toThrow();
	});
});
