import { ImageUploadedHandler } from '../../../../app/events/handlers/image-uploaded.handler';
import { type IFileRepository } from '../../../../domain/repositories/file.repository';

jest.mock('@nestjs-cls/transactional', () => ({
	Transactional: () => () => undefined,
}));
jest.mock('nestjs-cls', () => ({ UseCls: () => () => undefined }));

describe('ImageUploadedHandler', () => {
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

	const setup = (
		file: { mimeType: string; isPublic: boolean; variantWidths: number[] } | null = {
			mimeType: 'image/png',
			isPublic: true,
			variantWidths: [],
		},
	) => {
		const fileRepository = {
			findVariantSource: jest.fn().mockResolvedValue(file && { id: ID, ...file }),
		};
		const queue = { add: jest.fn().mockResolvedValue(undefined) };
		const handler = new ImageUploadedHandler(
			fileRepository as unknown as IFileRepository,
			queue as never,
		);
		return { handler: handler, fileRepository: fileRepository, queue: queue };
	};

	it('queues the variants of an uploaded image, deduped by file id', async () => {
		const { handler, queue } = setup();
		await handler.handle(event(ID));
		expect(queue.add).toHaveBeenCalledWith(
			'generate-image-variants',
			{ fileId: ID },
			expect.objectContaining({ jobId: `variants-${ID}`, attempts: 3 }),
		);
	});

	it('queues private images uploaded to the private bucket', async () => {
		const { handler, queue } = setup({
			mimeType: 'image/jpeg',
			isPublic: false,
			variantWidths: [],
		});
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
		['a non-image file', { mimeType: 'application/pdf', isPublic: true, variantWidths: [] }],
		[
			'a file that already has variants',
			{ mimeType: 'image/png', isPublic: true, variantWidths: [320] },
		],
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
