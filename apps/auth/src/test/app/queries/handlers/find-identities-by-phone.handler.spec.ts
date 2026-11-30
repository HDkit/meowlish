import { FindIdentitiesByPhoneQuery } from '../../../../app/queries/auth.find-identities-by-phone.query';
import { FindIdentitiesByPhoneQueryHandler } from '../../../../app/queries/handlers/find-identities-by-phone.handler';
import { ServiceUnavailableException } from '@nestjs/common';
import { CursorPaginationHelper } from '@server/utils';
import { of, throwError } from 'rxjs';

const variants = [
	{ width: 160, url: 'https://cdn/public/a-160.webp' },
	{ width: 320, url: 'https://cdn/public/a-320.webp' },
];

function setup(getUrls: jest.Mock) {
	const readRepo = {
		findIdentitiesByPhone: jest.fn().mockResolvedValue([
			{ id: 'a', avatarUrl: 'file-a', avatarVariants: [] },
			{ id: 'b', avatarUrl: 'file-b', avatarVariants: [] },
			{ id: 'c', avatarVariants: [] },
		]),
	};
	const fileService = { getUrls: getUrls };
	const handler = new FindIdentitiesByPhoneQueryHandler(
		{ create: () => new CursorPaginationHelper('test-secret') } as never,
		readRepo as never,
		{
			getService: () => fileService,
		} as never,
	);
	handler.onModuleInit();
	return { handler: handler, fileService: fileService };
}

describe('FindIdentitiesByPhoneQueryHandler avatar variants', () => {
	it('passes variants through, and gives [] to avatars without any', async () => {
		const { handler, fileService } = setup(
			jest.fn(() =>
				of({
					urls: { 'file-a': 'https://cdn/public/a', 'file-b': 'https://cdn/public/b' },
					variants: { 'file-a': { items: variants } },
				}),
			),
		);

		const result = await handler.execute(new FindIdentitiesByPhoneQuery({ phoneNumber: '0901' }));

		expect(result.identities).toEqual([
			{ id: 'a', avatarUrl: 'https://cdn/public/a', avatarVariants: variants },
			{ id: 'b', avatarUrl: 'https://cdn/public/b', avatarVariants: [] },
			{ id: 'c', avatarVariants: [] },
		]);
		expect(fileService.getUrls).toHaveBeenCalledWith({ ids: ['file-a', 'file-b'] });
	});

	it('fails when file-service is down', async () => {
		const { handler } = setup(jest.fn(() => throwError(() => new Error('unavailable'))));

		await expect(
			handler.execute(new FindIdentitiesByPhoneQuery({ phoneNumber: '0901' })),
		).rejects.toBeInstanceOf(ServiceUnavailableException);
	});
});
