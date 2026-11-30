import { FileUploadedHandler } from '../../../../app/events/handlers/file-uploaded.handler';
import { type IFileRepository } from '../../../../domain/repositories/file.repository';
import { FileContentStatus } from '../../../../enums/file-content-status.enum';

jest.mock('@nestjs-cls/transactional', () => ({
	Transactional: () => () => undefined,
}));
jest.mock('nestjs-cls', () => ({ UseCls: () => () => undefined }));

describe('FileUploadedHandler', () => {
	const ID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
	/** The shape MinIO's AMQP target publishes (trimmed to what matters, plus noise). */
	const event = (key: string, bucket = 'public') => ({
		EventName: 's3:ObjectCreated:Post',
		Key: `${bucket}/${key}`,
		Records: [
			{
				eventName: 's3:ObjectCreated:Post',
				s3: { bucket: { name: bucket, arn: 'x' }, object: { key: key, size: 10 } },
			},
		],
	});

	type Row = { mimeType: string; isPublic: boolean; contentStatus: FileContentStatus };
	const pending: Row = {
		mimeType: 'application/pdf',
		isPublic: true,
		contentStatus: FileContentStatus.Pending,
	};

	const setup = (file: Row | null = pending) => {
		const fileRepository = {
			findForProcessing: jest
				.fn()
				.mockResolvedValue(file && { id: ID, variantWidths: [], ...file }),
		};
		const queue = { add: jest.fn().mockResolvedValue(undefined) };
		const handler = new FileUploadedHandler(
			fileRepository as unknown as IFileRepository,
			queue as never,
		);
		return { handler: handler, queue: queue };
	};

	it('queues the content check of any pending upload, deduped by file id', async () => {
		const { handler, queue } = setup();
		await handler.handle(event(ID));
		expect(queue.add).toHaveBeenCalledWith(
			'verify-file-content',
			{ fileId: ID },
			expect.objectContaining({ jobId: `verify-${ID}`, attempts: 3 }),
		);
	});

	it('queues private uploads that landed in the private bucket', async () => {
		const { handler, queue } = setup({ ...pending, isPublic: false });
		await handler.handle(event(ID, 'private'));
		expect(queue.add).toHaveBeenCalled();
	});

	it.each([
		['a non-uuid key', event('not-a-file-id')],
		['a variant key', event(`${ID}/w320.webp`)],
		['a key in the wrong bucket', event(ID, 'private')],
	])('ignores %s', async (_name, message) => {
		const { handler, queue } = setup();
		await handler.handle(message);
		expect(queue.add).not.toHaveBeenCalled();
	});

	it.each([
		['an unknown file', null],
		['an already verified file', { ...pending, contentStatus: FileContentStatus.Verified }],
		['a rejected file', { ...pending, contentStatus: FileContentStatus.Rejected }],
	])('skips %s', async (_name, file) => {
		const { handler, queue } = setup(file);
		await handler.handle(event(ID));
		expect(queue.add).not.toHaveBeenCalled();
	});

	it('rejects a payload that is not a bucket notification', async () => {
		const { handler } = setup();
		await expect(handler.handle({ hello: 'world' })).rejects.toThrow();
	});

	it('propagates a failure to queue the job so the message is retried', async () => {
		const { handler, queue } = setup();
		queue.add.mockRejectedValueOnce(new Error('redis down'));
		await expect(handler.handle(event(ID))).rejects.toThrow('redis down');
	});
});
