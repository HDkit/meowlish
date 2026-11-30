import { FileContentStatus } from '../../../enums/file-content-status.enum';
import { ImageVariantsWorker } from '../../../infra/jobs/image-variants.job';
import sharp from 'sharp';
import { Readable } from 'stream';

const png = (width: number, height: number) =>
	sharp({
		create: { width: width, height: height, channels: 3, background: { r: 0, g: 128, b: 255 } },
	})
		.png()
		.toBuffer();

describe('ImageVariantsWorker', () => {
	const setup = async (
		options: {
			original?: Buffer | 'missing';
			file?: {
				mimeType: string;
				isPublic: boolean;
				variantWidths: number[];
				contentStatus?: FileContentStatus;
			} | null;
			saved?: boolean;
		} = {},
	) => {
		const original = options.original ?? (await png(1000, 500));
		const file =
			options.file === undefined ?
				{ mimeType: 'image/png', isPublic: true, variantWidths: [] }
			:	options.file;
		const repo = {
			findForProcessing: jest
				.fn()
				.mockResolvedValue(
					file && { id: 'f1', contentStatus: FileContentStatus.Verified, ...file },
				),
			setVariants: jest.fn().mockResolvedValue(options.saved ?? true),
		};
		const written = new Map<string, { bucket: string; data: Buffer; meta: unknown }>();
		const minio = {
			getObject: jest.fn(() =>
				original === 'missing' ?
					Promise.reject(Object.assign(new Error('nope'), { code: 'NoSuchKey' }))
				:	Promise.resolve(Readable.from([original])),
			),
			putObject: jest.fn(
				(bucket: string, key: string, data: Buffer, _size: number, meta: unknown) => {
					written.set(key, { bucket: bucket, data: data, meta: meta });
					return Promise.resolve({});
				},
			),
			removeObjects: jest.fn().mockResolvedValue([]),
		};
		const logger = { warn: jest.fn() };
		const worker = new ImageVariantsWorker(repo as never, minio as never, logger as never);
		return { worker: worker, repo: repo, minio: minio, logger: logger, written: written };
	};

	it('writes WebP copies narrower than the original and records them', async () => {
		const { worker, repo, written } = await setup();
		await worker.process({ name: 'generate-image-variants', data: { fileId: 'f1' } });

		expect([...written.keys()]).toEqual(['f1/w320.webp', 'f1/w640.webp']);
		const w320 = written.get('f1/w320.webp');
		expect(w320?.bucket).toBe('public');
		expect(w320?.meta).toEqual({ 'Content-Type': 'image/webp' });
		const meta = await sharp(w320?.data).metadata();
		expect(meta).toMatchObject({ format: 'webp', width: 320, height: 160 });
		expect(repo.setVariants).toHaveBeenCalledWith('f1', [320, 640], { width: 1000, height: 500 });
	});

	it('writes private images back to the private bucket', async () => {
		const { worker, written } = await setup({
			file: { mimeType: 'image/png', isPublic: false, variantWidths: [] },
		});
		await worker.generate('f1');
		expect(written.get('f1/w320.webp')?.bucket).toBe('private');
	});

	it('never upscales: a small image gets no copies but its size is recorded', async () => {
		const { worker, repo, written } = await setup({ original: await png(200, 100) });
		await worker.generate('f1');
		expect(written.size).toBe(0);
		expect(repo.setVariants).toHaveBeenCalledWith('f1', [], { width: 200, height: 100 });
	});

	it('logs and records nothing for a file that is not a decodable image', async () => {
		const { worker, repo, minio, logger } = await setup({
			original: Buffer.from('definitely not a png'),
		});
		await worker.generate('f1');
		expect(minio.putObject).not.toHaveBeenCalled();
		expect(repo.setVariants).not.toHaveBeenCalled();
		expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('f1'));
	});

	it('skips a file whose original was never uploaded', async () => {
		const { worker, repo } = await setup({ original: 'missing' });
		await worker.generate('f1');
		expect(repo.setVariants).not.toHaveBeenCalled();
	});

	it.each([
		['an unknown file', null],
		['a non-image file', { mimeType: 'application/pdf', isPublic: true, variantWidths: [] }],
		[
			'a file that already has variants',
			{ mimeType: 'image/png', isPublic: true, variantWidths: [320] },
		],
		[
			'a file whose content was not checked yet',
			{
				mimeType: 'image/png',
				isPublic: true,
				variantWidths: [],
				contentStatus: FileContentStatus.Pending,
			},
		],
		[
			'a rejected file',
			{
				mimeType: 'image/png',
				isPublic: true,
				variantWidths: [],
				contentStatus: FileContentStatus.Rejected,
			},
		],
	])('does nothing for %s', async (_name, file) => {
		const { worker, minio } = await setup({ file: file });
		await worker.generate('f1');
		expect(minio.getObject).not.toHaveBeenCalled();
	});

	it('deletes the copies it wrote when the row was removed meanwhile', async () => {
		const { worker, minio } = await setup({ saved: false });
		await worker.generate('f1');
		expect(minio.removeObjects).toHaveBeenCalledWith('public', ['f1/w320.webp', 'f1/w640.webp']);
	});

	it('propagates storage errors so BullMQ retries the job', async () => {
		const { worker, minio, repo } = await setup();
		minio.putObject.mockRejectedValueOnce(new Error('minio down'));
		await expect(worker.generate('f1')).rejects.toThrow('minio down');
		expect(repo.setVariants).not.toHaveBeenCalled();
	});

	it('ignores other job names and rejects a job without a file id', async () => {
		const { worker, repo } = await setup();
		await worker.process({ name: 'something-else', data: { fileId: 'f1' } });
		expect(repo.findForProcessing).not.toHaveBeenCalled();
		await expect(worker.process({ name: 'generate-image-variants', data: {} })).rejects.toThrow();
	});
});
