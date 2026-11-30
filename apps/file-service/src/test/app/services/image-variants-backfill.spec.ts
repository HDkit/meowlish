import { backfillImageVariants } from '../../../app/services/image-variants-backfill';

describe('backfillImageVariants', () => {
	const setup = (ids: string[]) => {
		const sorted = [...ids].sort();
		const source = {
			findUnprocessedImageIds: jest.fn((afterId: string | undefined, limit: number) =>
				Promise.resolve(sorted.filter(id => afterId === undefined || id > afterId).slice(0, limit)),
			),
		};
		const queue = { add: jest.fn().mockResolvedValue(undefined) };
		return { source: source, queue: queue };
	};

	it('queues a deduped job for every unprocessed image, a batch at a time', async () => {
		const { source, queue } = setup(['c', 'a', 'b', 'd', 'e']);
		await expect(backfillImageVariants(source, queue, { batchSize: 2 })).resolves.toBe(5);
		expect(queue.add.mock.calls.map(([, data]) => data as unknown)).toEqual(
			['a', 'b', 'c', 'd', 'e'].map(id => ({ fileId: id })),
		);
		expect(queue.add).toHaveBeenCalledWith(
			'generate-image-variants',
			{ fileId: 'a' },
			expect.objectContaining({ jobId: 'variants-a', attempts: 3 }),
		);
		expect(source.findUnprocessedImageIds.mock.calls).toEqual([
			[undefined, 2],
			['b', 2],
			['d', 2],
			['e', 2],
		]);
	});

	it('stops at the limit', async () => {
		const { source, queue } = setup(['a', 'b', 'c', 'd']);
		await expect(backfillImageVariants(source, queue, { batchSize: 2, limit: 3 })).resolves.toBe(3);
		expect(queue.add).toHaveBeenCalledTimes(3);
		expect(source.findUnprocessedImageIds).toHaveBeenLastCalledWith('b', 1);
	});

	it('only counts on a dry run', async () => {
		const { source, queue } = setup(['a', 'b']);
		await expect(backfillImageVariants(source, queue, { dryRun: true })).resolves.toBe(2);
		expect(queue.add).not.toHaveBeenCalled();
	});

	it('does nothing when every image is processed', async () => {
		const { source, queue } = setup([]);
		await expect(backfillImageVariants(source, queue)).resolves.toBe(0);
		expect(queue.add).not.toHaveBeenCalled();
	});

	it('propagates a failure to queue so the run can be repeated', async () => {
		const { source, queue } = setup(['a']);
		queue.add.mockRejectedValueOnce(new Error('redis down'));
		await expect(backfillImageVariants(source, queue)).rejects.toThrow('redis down');
	});
});
