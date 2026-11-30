import { FileContentStatus } from '../../../enums/file-content-status.enum';
import { FilePrismaRepositoryImpl } from '../../../infra/repositories/file.prisma.repository.impl';

describe('FilePrismaRepositoryImpl.decrementRef', () => {
	const setup = (known: string[]) => {
		let inFlight = 0;
		let maxInFlight = 0;
		const updateMany = jest.fn(async ({ where }: { where: { id: unknown } }) => {
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await Promise.resolve();
			inFlight--;
			return { count: typeof where.id === 'string' && known.includes(where.id) ? 1 : 0 };
		});
		const repo = new FilePrismaRepositoryImpl({
			tx: { file: { updateMany: updateMany } },
		} as never);
		return { repo: repo, updateMany: updateMany, maxInFlight: () => maxInFlight };
	};

	it('skips an unknown id and still decrements the others', async () => {
		const { repo, updateMany } = setup(['a', 'c']);

		await expect(
			repo.decrementRef([{ id: 'a', count: 2 }, { id: 'missing' }, { id: 'c' }]),
		).resolves.toBeUndefined();

		expect(updateMany.mock.calls.map(([args]) => args)).toEqual([
			{ where: { id: 'a' }, data: { refCount: { decrement: 2 } } },
			{ where: { id: 'missing' }, data: { refCount: { decrement: 1 } } },
			{ where: { id: 'c' }, data: { refCount: { decrement: 1 } } },
			{
				where: { id: { in: ['a', 'missing', 'c'] }, refCount: { lt: 0 } },
				data: { refCount: 0 },
			},
		]);
	});

	it('clamps the counts at 0 after decrementing, in the same transaction', async () => {
		const { repo, updateMany } = setup(['a']);
		await repo.decrementRef([{ id: 'a', count: 3 }]);
		expect(updateMany).toHaveBeenLastCalledWith({
			where: { id: { in: ['a'] }, refCount: { lt: 0 } },
			data: { refCount: 0 },
		});
	});

	it('does nothing for an empty list', async () => {
		const { repo, updateMany } = setup([]);
		await repo.decrementRef([]);
		expect(updateMany).not.toHaveBeenCalled();
	});

	it('runs the updates sequentially in the shared transaction', async () => {
		const { repo, maxInFlight } = setup(['a', 'b', 'c']);
		await repo.decrementRef([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
		expect(maxInFlight()).toBe(1);
	});

	it('propagates real database errors', async () => {
		const { repo, updateMany } = setup(['a']);
		updateMany.mockRejectedValueOnce(new Error('connection lost'));
		await expect(repo.decrementRef([{ id: 'a' }])).rejects.toThrow('connection lost');
	});
});

describe('FilePrismaRepositoryImpl.lockOrphanedFiles', () => {
	const setup = () => {
		const queryRaw = jest.fn().mockResolvedValue([
			{ id: 'a', isPublic: true, variantWidths: [320, 640] },
			{ id: 'b', isPublic: false, variantWidths: null },
		]);
		const repo = new FilePrismaRepositoryImpl({ tx: { $queryRaw: queryRaw } } as never);
		const sql = () => {
			const [strings] = queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
			return strings.join('?').replace(/\s+/g, ' ');
		};
		const params = () => (queryRaw.mock.calls[0] as unknown[]).slice(1);
		return { repo: repo, sql: sql, params: params };
	};

	it('locks unreferenced, non-system rows untouched since the cutoff, skipping locked ones', async () => {
		const { repo, sql, params } = setup();
		const cutoff = new Date('2026-11-12T11:00:00Z');
		await expect(repo.lockOrphanedFiles(cutoff, 100)).resolves.toEqual([
			{ id: 'a', isPublic: true, variantWidths: [320, 640] },
			{ id: 'b', isPublic: false, variantWidths: [] },
		]);
		expect(sql()).toContain('"variant_widths" AS "variantWidths"');
		expect(sql()).toContain('"ref_count" <= 0');
		expect(sql()).toContain('"is_system" = false');
		expect(sql()).toContain('"updatedAt" < ?::timestamp');
		expect(sql()).toContain('LIMIT ? FOR UPDATE SKIP LOCKED');
		expect(sql()).not.toContain('startsWith');
		expect(params()).toEqual(['2026-11-12T11:00:00.000Z', 100]);
	});
});

describe('FilePrismaRepositoryImpl.removeOrphaned', () => {
	it('re-checks that the rows are still unreferenced and not system files', async () => {
		const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
		const repo = new FilePrismaRepositoryImpl({
			tx: { file: { deleteMany: deleteMany } },
		} as never);
		await repo.removeOrphaned(['a', 'b']);
		expect(deleteMany).toHaveBeenCalledWith({
			where: { id: { in: ['a', 'b'] }, refCount: { lte: 0 }, isSystem: false },
		});
	});

	it('skips the query for an empty list', async () => {
		const deleteMany = jest.fn();
		const repo = new FilePrismaRepositoryImpl({
			tx: { file: { deleteMany: deleteMany } },
		} as never);
		await repo.removeOrphaned([]);
		expect(deleteMany).not.toHaveBeenCalled();
	});
});

describe('FilePrismaRepositoryImpl.setVariants', () => {
	const setup = (count: number) => {
		const updateMany = jest.fn().mockResolvedValue({ count: count });
		const repo = new FilePrismaRepositoryImpl({
			tx: { file: { updateMany: updateMany } },
		} as never);
		return { repo: repo, updateMany: updateMany };
	};

	it('records the widths and the original size', async () => {
		const { repo, updateMany } = setup(1);
		await expect(repo.setVariants('a', [320, 640], { width: 1000, height: 500 })).resolves.toBe(
			true,
		);
		expect(updateMany).toHaveBeenCalledWith({
			where: { id: 'a' },
			data: { variantWidths: [320, 640], width: 1000, height: 500 },
		});
	});

	it('reports a row deleted meanwhile instead of throwing', async () => {
		const { repo } = setup(0);
		await expect(repo.setVariants('gone', [320], { width: 400, height: 400 })).resolves.toBe(false);
	});
});

describe('FilePrismaRepositoryImpl content status', () => {
	it('serves only verified files', async () => {
		const findMany = jest.fn().mockResolvedValue([]);
		const repo = new FilePrismaRepositoryImpl({ tx: { file: { findMany: findMany } } } as never);
		await repo.getFilesPravicySettings(['a']);
		expect(findMany).toHaveBeenCalledWith(
			expect.objectContaining({ where: { id: { in: ['a'] }, contentStatus: 'VERIFIED' } }),
		);
	});

	it('settles only a pending file and reports whether it did', async () => {
		const updateMany = jest
			.fn()
			.mockResolvedValueOnce({ count: 1 })
			.mockResolvedValueOnce({ count: 0 });
		const repo = new FilePrismaRepositoryImpl({
			tx: { file: { updateMany: updateMany } },
		} as never);
		await expect(repo.settleContentStatus('a', FileContentStatus.Rejected)).resolves.toBe(true);
		await expect(repo.settleContentStatus('a', FileContentStatus.Verified)).resolves.toBe(false);
		expect(updateMany).toHaveBeenCalledWith({
			where: { id: 'a', contentStatus: 'PENDING' },
			data: { contentStatus: 'REJECTED' },
		});
	});

	it('maps the stored status onto the domain enum', async () => {
		const findUnique = jest.fn().mockResolvedValue({
			id: 'a',
			isPublic: true,
			variantWidths: [],
			mimeType: 'image/png',
			contentStatus: 'REJECTED',
		});
		const repo = new FilePrismaRepositoryImpl({
			tx: { file: { findUnique: findUnique } },
		} as never);
		await expect(repo.findForProcessing('a')).resolves.toMatchObject({
			contentStatus: FileContentStatus.Rejected,
		});
	});

	it('finds pending files in the given window, oldest first', async () => {
		const findMany = jest.fn().mockResolvedValue([{ id: 'a' }]);
		const repo = new FilePrismaRepositoryImpl({ tx: { file: { findMany: findMany } } } as never);
		const after = new Date('2026-12-01T11:00:00Z');
		const before = new Date('2026-12-01T11:59:30Z');
		await expect(repo.findPendingIds(after, before, 10)).resolves.toEqual(['a']);
		expect(findMany).toHaveBeenCalledWith({
			where: { contentStatus: 'PENDING', updatedAt: { gt: after, lt: before } },
			orderBy: { updatedAt: 'asc' },
			take: 10,
			select: { id: true },
		});
	});
});
