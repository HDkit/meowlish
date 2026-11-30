import { HydrateManyQuery } from '../../../../app/queries/auth.hydrate-many.query';
import { HydrateManyQueryHandler } from '../../../../app/queries/handlers/hydrate-many.handler';
import { of, throwError } from 'rxjs';

const variants = [
	{ width: 160, url: 'https://cdn/public/a-160.webp' },
	{ width: 320, url: 'https://cdn/public/a-320.webp' },
];

function setup(getUrls: jest.Mock) {
	const readRepo = {
		hydrateMany: jest.fn().mockResolvedValue([
			{ id: 'a', avatarUrl: 'file-a', avatarVariants: [] },
			{ id: 'b', avatarUrl: 'file-b', avatarVariants: [] },
			{ id: 'c', avatarVariants: [] },
		]),
	};
	const fileService = { getUrls: getUrls };
	const handler = new HydrateManyQueryHandler(
		readRepo as never,
		{
			getService: () => fileService,
		} as never,
	);
	handler.onModuleInit();
	return { handler: handler, fileService: fileService };
}

describe('HydrateManyQueryHandler avatar variants', () => {
	it('passes variants through, and gives [] to avatars without any', async () => {
		const { handler, fileService } = setup(
			jest.fn(() =>
				of({
					urls: { 'file-a': 'https://cdn/public/a', 'file-b': 'https://cdn/public/b' },
					variants: { 'file-a': { items: variants } },
				}),
			),
		);

		await expect(handler.execute(new HydrateManyQuery({ ids: ['a', 'b', 'c'] }))).resolves.toEqual([
			{ id: 'a', avatarUrl: 'https://cdn/public/a', avatarVariants: variants },
			{ id: 'b', avatarUrl: 'https://cdn/public/b', avatarVariants: [] },
			{ id: 'c', avatarVariants: [] },
		]);
		expect(fileService.getUrls).toHaveBeenCalledWith({ ids: ['file-a', 'file-b'] });
	});

	it('leaves out avatars file-service does not serve (e.g. still being verified)', async () => {
		const { handler } = setup(
			jest.fn(() => of({ urls: { 'file-a': 'https://cdn/public/a' }, variants: {} })),
		);

		const identities = await handler.execute(new HydrateManyQuery({ ids: ['a', 'b', 'c'] }));
		expect(identities.map(i => i.avatarUrl)).toEqual([
			'https://cdn/public/a',
			undefined,
			undefined,
		]);
	});

	it('keeps raw file ids and no variants when file-service is down', async () => {
		const { handler } = setup(jest.fn(() => throwError(() => new Error('unavailable'))));

		await expect(handler.execute(new HydrateManyQuery({ ids: ['a', 'b', 'c'] }))).resolves.toEqual([
			{ id: 'a', avatarUrl: 'file-a', avatarVariants: [] },
			{ id: 'b', avatarUrl: 'file-b', avatarVariants: [] },
			{ id: 'c', avatarVariants: [] },
		]);
	});
});
