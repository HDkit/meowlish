import { FileService } from '../../../app/services/file.service';
import { BadRequestException } from '@nestjs/common';

const setup = (ownedByUser: string[] = []) => {
	const repo = {
		create: jest.fn().mockResolvedValue('new-id'),
		findIdsUploadedBy: jest.fn().mockResolvedValue(ownedByUser),
	};
	const minio = {};
	const signing = {
		presignedPostPolicy: jest.fn().mockResolvedValue({ postURL: 'u', formData: {} }),
	};
	const config = { getOrThrow: jest.fn().mockReturnValue({}) };
	const service = new FileService(minio as never, repo as never, config as never);
	Object.assign(service, { signingClient: signing });
	return { repo: repo, service: service };
};

describe('FileService uploader ownership', () => {
	it('records the uploader when a presigned upload URL is issued', async () => {
		const { repo, service } = setup();
		await service.getPresignedUrl(
			{ fileName: 'a.png', fileSize: 10, contentType: 'image/png' },
			true,
			'user-1',
		);
		expect(repo.create).toHaveBeenCalledWith(
			{ fileName: 'a.png', fileSize: 10, contentType: 'image/png' },
			true,
			'user-1',
		);
	});

	it('reports ok when every file was uploaded by the user', async () => {
		const { repo, service } = setup(['f1', 'f2']);
		await expect(service.checkFilesOwnedBy(['f1', 'f2', 'f1'], 'user-1')).resolves.toEqual({
			ok: true,
			foreignIds: [],
		});
		expect(repo.findIdsUploadedBy).toHaveBeenCalledWith(['f1', 'f2'], 'user-1');
	});

	it('lists files uploaded by someone else, legacy files and unknown ids as foreign', async () => {
		const { service } = setup(['f1']);
		await expect(service.checkFilesOwnedBy(['f1', 'theirs', 'legacy'], 'user-1')).resolves.toEqual({
			ok: false,
			foreignIds: ['theirs', 'legacy'],
		});
	});

	it('is ok for an empty list without touching the database', async () => {
		const { repo, service } = setup();
		await expect(service.checkFilesOwnedBy([], 'user-1')).resolves.toEqual({
			ok: true,
			foreignIds: [],
		});
		expect(repo.findIdsUploadedBy).not.toHaveBeenCalled();
	});
});

describe('FileService presigned upload', () => {
	it('expires the upload URL after 15 minutes', async () => {
		const { service } = setup();
		const policySpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
		const signing = (service as unknown as { signingClient: { presignedPostPolicy: jest.Mock } })
			.signingClient;
		await service.getPresignedUrl(
			{ fileName: 'a.png', fileSize: 10, contentType: 'image/png' },
			true,
			'user-1',
		);
		policySpy.mockRestore();
		const policy = (signing.presignedPostPolicy.mock.calls as [unknown][])[0][0] as {
			policy: { expiration: string };
		};
		expect(policy.policy.expiration).toBe(new Date(1_000_000 + 15 * 60 * 1000).toISOString());
	});

	it('signs for the id of the freshly created row, never a client-supplied key', async () => {
		const { service, repo } = setup();
		repo.create.mockResolvedValueOnce('fresh-id');
		const signing = (service as unknown as { signingClient: { presignedPostPolicy: jest.Mock } })
			.signingClient;
		const res = await service.getPresignedUrl(
			{ fileName: 'SYSTEM_x.png', fileSize: 10, contentType: 'image/png' },
			true,
			'user-1',
		);
		const policy = (signing.presignedPostPolicy.mock.calls as [unknown][])[0][0] as {
			formData: { key: string };
		};
		expect(policy.formData.key).toBe('fresh-id');
		expect(res.id).toBe('fresh-id');
	});
});

describe('FileService.removeObjects', () => {
	const setup = (results: Record<string, unknown[]> = {}) => {
		const minio = {
			removeObjects: jest.fn((bucket: string) => Promise.resolve(results[bucket] ?? [])),
		};
		const config = { getOrThrow: jest.fn().mockReturnValue({}) };
		const service = new FileService(minio as never, {} as never, config as never);
		return { minio: minio, service: service };
	};
	/** Every key a file could have: the original and each current variant width. */
	const keysOf = (id: string) => [id, `${id}/w320.webp`, `${id}/w640.webp`, `${id}/w1280.webp`];
	const files = [
		{ id: 'pub', isPublic: true, variantWidths: [320, 640] },
		{ id: 'priv', isPublic: false, variantWidths: [] },
		{ id: 'priv2', isPublic: false, variantWidths: [] },
	];

	it('deletes each original and its variants from its bucket and reports every id as removed', async () => {
		const { minio, service } = setup();
		await expect(service.removeObjects(files)).resolves.toEqual(['pub', 'priv', 'priv2']);
		expect(minio.removeObjects).toHaveBeenCalledWith('public', keysOf('pub'));
		expect(minio.removeObjects).toHaveBeenCalledWith('private', [
			...keysOf('priv'),
			...keysOf('priv2'),
		]);
	});

	it('also deletes recorded variants of widths no longer generated', async () => {
		const { minio, service } = setup();
		await service.removeObjects([{ id: 'old', isPublic: true, variantWidths: [480] }]);
		expect(minio.removeObjects).toHaveBeenCalledWith('public', [
			'old',
			'old/w480.webp',
			'old/w320.webp',
			'old/w640.webp',
			'old/w1280.webp',
		]);
	});

	it('leaves out the ids whose delete the storage rejected', async () => {
		// minio-js returns the per-key <Error> entries of the DeleteObjects response.
		const { service } = setup({
			private: [
				{ Code: 'AccessDenied', Key: 'priv' },
				{ Error: { Code: 'InternalError', Key: 'priv2' } },
			],
		});
		await expect(service.removeObjects(files)).resolves.toEqual(['pub']);
	});

	it('keeps a file whose original was deleted but one of its variants was not', async () => {
		const { service } = setup({ public: [{ Code: 'InternalError', Key: 'pub/w640.webp' }] });
		await expect(service.removeObjects(files)).resolves.toEqual(['priv', 'priv2']);
	});

	it('skips a bucket with nothing to delete', async () => {
		const { minio, service } = setup();
		await service.removeObjects([{ id: 'pub', isPublic: true, variantWidths: [] }]);
		expect(minio.removeObjects).toHaveBeenCalledTimes(1);
	});

	it('propagates a failed storage request', async () => {
		const { minio, service } = setup();
		minio.removeObjects.mockRejectedValueOnce(new Error('minio down'));
		await expect(service.removeObjects(files)).rejects.toThrow('minio down');
	});
});

describe('FileService.getFilesUrls', () => {
	const setup = (rows: { id: string; isPublic: boolean; variantWidths: number[] }[]) => {
		const repo = { getFilesPravicySettings: jest.fn().mockResolvedValue(rows) };
		const config = {
			getOrThrow: jest.fn((key: string) =>
				key === 'env' ? 'development' : { publicUrl: 'https://cdn.test/' },
			),
		};
		const signing = {
			presignedGetObject: jest.fn((bucket: string, key: string, expiry: number) =>
				Promise.resolve(`signed:${bucket}/${key}?${expiry}`),
			),
		};
		const service = new FileService({} as never, repo as never, config as never);
		Object.assign(service, { signingClient: signing });
		return { service: service, signing: signing };
	};

	it('returns public originals and their variants as plain URLs, narrowest first', async () => {
		const { service, signing } = setup([
			{ id: 'img', isPublic: true, variantWidths: [1280, 320] },
			{ id: 'pdf', isPublic: true, variantWidths: [] },
		]);
		await expect(service.getFilesUrls(['img', 'pdf'])).resolves.toEqual({
			urls: { img: 'https://cdn.test/public/img', pdf: 'https://cdn.test/public/pdf' },
			variants: {
				img: [
					{ width: 320, url: 'https://cdn.test/public/img/w320.webp' },
					{ width: 1280, url: 'https://cdn.test/public/img/w1280.webp' },
				],
			},
		});
		expect(signing.presignedGetObject).not.toHaveBeenCalled();
	});

	it('presigns every private variant separately for 5 minutes', async () => {
		const { service } = setup([{ id: 'p', isPublic: false, variantWidths: [640] }]);
		await expect(service.getFilesUrls(['p'])).resolves.toEqual({
			urls: { p: 'signed:private/p?300' },
			variants: { p: [{ width: 640, url: 'signed:private/p/w640.webp?300' }] },
		});
	});

	it('leaves unknown ids out', async () => {
		const { service } = setup([]);
		await expect(service.getFilesUrls(['missing'])).resolves.toEqual({ urls: {}, variants: {} });
	});
});

describe('FileService.getPresignedUrl validation', () => {
	it.each([
		['too large', { fileName: 'a.png', fileSize: 11 * 1024 * 1024, contentType: 'image/png' }],
		[
			'disallowed type',
			{ fileName: 'a.exe', fileSize: 10, contentType: 'application/x-msdownload' },
		],
		['zero-byte', { fileName: 'a.png', fileSize: 0, contentType: 'image/png' }],
		['negative-size', { fileName: 'a.png', fileSize: -5, contentType: 'image/png' }],
		['fractional-size', { fileName: 'a.png', fileSize: 1.5, contentType: 'image/png' }],
	])('rejects a %s file with 400 before inserting a row', async (_name, metadata) => {
		const { repo, service } = setup();
		await expect(service.getPresignedUrl(metadata, true, 'user-1')).rejects.toBeInstanceOf(
			BadRequestException,
		);
		expect(repo.create).not.toHaveBeenCalled();
	});
});
