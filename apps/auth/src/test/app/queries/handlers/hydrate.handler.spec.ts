import { HydrateQuery } from '../../../../app/queries/auth.hydrate.query';
import { HydrateQueryHandler } from '../../../../app/queries/handlers/hydrate.handler';
import { of, throwError } from 'rxjs';

const variants = [
	{ width: 160, url: 'https://cdn/public/their-file-160.webp' },
	{ width: 320, url: 'https://cdn/public/their-file-320.webp' },
];

function setup(getUrls: jest.Mock) {
	const readRepo = {
		hydrate: jest
			.fn()
			.mockResolvedValue({ id: 'someone-else', avatarUrl: 'their-file', avatarVariants: [] }),
	};
	const fileService = { getUrls: getUrls };
	const handler = new HydrateQueryHandler(
		readRepo as never,
		{
			getService: () => fileService,
		} as never,
	);
	handler.onModuleInit();
	return { handler: handler, fileService: fileService };
}

describe('HydrateQueryHandler avatar URLs', () => {
	it('viewing any avatar URL still works', async () => {
		// Another user's identity, with an avatar they uploaded: no uploader check on read.
		const { handler, fileService } = setup(
			jest.fn(() => of({ urls: { 'their-file': 'https://cdn/public/their-file' }, variants: {} })),
		);

		await expect(handler.execute(new HydrateQuery({ id: 'someone-else' }))).resolves.toMatchObject({
			avatarUrl: 'https://cdn/public/their-file',
			avatarVariants: [],
		});
		expect(fileService.getUrls).toHaveBeenCalledWith({ ids: ['their-file'] });
	});

	it('passes the avatar variants through', async () => {
		const { handler } = setup(
			jest.fn(() =>
				of({
					urls: { 'their-file': 'https://cdn/public/their-file' },
					variants: { 'their-file': { items: variants } },
				}),
			),
		);

		await expect(handler.execute(new HydrateQuery({ id: 'someone-else' }))).resolves.toMatchObject({
			avatarUrl: 'https://cdn/public/their-file',
			avatarVariants: variants,
		});
	});

	it('leaves the avatar out while file-service does not serve it (e.g. being verified)', async () => {
		const { handler } = setup(jest.fn(() => of({ urls: {}, variants: {} })));

		const identity = await handler.execute(new HydrateQuery({ id: 'someone-else' }));
		expect(identity.avatarUrl).toBeUndefined();
		expect(identity.avatarVariants).toEqual([]);
	});

	it('keeps the raw file id and no variants when file-service is down', async () => {
		const { handler } = setup(jest.fn(() => throwError(() => new Error('unavailable'))));

		await expect(handler.execute(new HydrateQuery({ id: 'someone-else' }))).resolves.toMatchObject({
			avatarUrl: 'their-file',
			avatarVariants: [],
		});
	});
});
