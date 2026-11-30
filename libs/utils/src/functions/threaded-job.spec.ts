import { type ThreadedJob, threadedJobProcessor } from './threaded-job';
import { NestFactory } from '@nestjs/core';

class TestModule {}
class TestHandler {
	process(): Promise<void> {
		return Promise.resolve();
	}
}

describe('threadedJobProcessor', () => {
	const handler = { process: jest.fn((job: ThreadedJob) => Promise.resolve(void job)) };
	const app = { get: jest.fn(() => handler), useLogger: jest.fn() };
	let create: jest.SpyInstance;

	beforeEach(() => {
		jest.clearAllMocks();
		create = jest.spyOn(NestFactory, 'createApplicationContext').mockResolvedValue(app as never);
	});

	afterEach(() => create.mockRestore());

	it('boots the context once and runs every job through the handler', async () => {
		const processor = threadedJobProcessor(TestModule, TestHandler);
		await processor({ name: 'a' });
		await processor({ name: 'b' });
		expect(create).toHaveBeenCalledTimes(1);
		expect(create).toHaveBeenCalledWith(TestModule, { bufferLogs: true });
		expect(app.useLogger).toHaveBeenCalledTimes(1);
		expect(handler.process.mock.calls).toEqual([[{ name: 'a' }], [{ name: 'b' }]]);
	});

	it('retries the boot on the next job when it failed', async () => {
		create.mockRejectedValueOnce(new Error('db down'));
		const processor = threadedJobProcessor(TestModule, TestHandler);
		await expect(processor({ name: 'a' })).rejects.toThrow('db down');
		await processor({ name: 'b' });
		expect(create).toHaveBeenCalledTimes(2);
		expect(handler.process).toHaveBeenCalledWith({ name: 'b' });
	});

	it('fails the job when the handler throws', async () => {
		handler.process.mockRejectedValueOnce(new Error('boom'));
		const processor = threadedJobProcessor(TestModule, TestHandler);
		await expect(processor({ name: 'a' })).rejects.toThrow('boom');
	});
});
