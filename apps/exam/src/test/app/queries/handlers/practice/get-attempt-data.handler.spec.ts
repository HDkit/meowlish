import { GetAttemptDataQueryHandler } from '../../../../../app/queries/handlers/practice/get-attempt-data.handler';
import { GetAttemptDataQuery } from '../../../../../app/queries/practice/exam.get-attempt-data.query';
import { type AttemptSavedData } from '../../../../../domain/read-models/practice/attempt-save-data.read-model';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { of } from 'rxjs';

const urlMap = {
	urls: { img: 'https://cdn/img.png', audio: 'https://cdn/audio.mp3', q: 'https://cdn/q.png' },
	variants: {
		img: { items: [{ width: 320, url: 'https://cdn/img-320.webp' }] },
		q: { items: [{ width: 640, url: 'https://cdn/q-640.webp' }] },
	},
};

const make = (owner: string | null, data: AttemptSavedData | null = null) => {
	const repo = {
		getAttemptSavedData: jest.fn().mockResolvedValue(data),
		getAttemptOwner: jest.fn().mockResolvedValue(owner),
	};
	const getUrls = jest.fn().mockReturnValue(of(urlMap));
	const handler = new GetAttemptDataQueryHandler(
		repo as never,
		{ getService: () => ({ getUrls: getUrls }) } as never,
	);
	handler.onModuleInit();
	return { handler: handler, getUrls: getUrls };
};

const query = () => new GetAttemptDataQuery({ attemptId: 'a1' });

const savedData = (): AttemptSavedData => ({
	responses: [],
	startedAt: new Date(0),
	durationLimit: 60,
	sections: [
		{
			id: 's1',
			directive: '',
			order: 0,
			type: 'LISTENING',
			fileUrls: ['img', 'missing', 'audio'],
			files: [],
			questions: [],
			sections: [
				{
					id: 's2',
					directive: '',
					order: 0,
					type: 'LISTENING',
					fileUrls: [],
					files: [],
					sections: [],
					questions: [
						{
							id: 'q1',
							content: '',
							type: 'MULTIPLE_CHOICE',
							order: 0,
							fileUrls: ['q'],
							files: [],
							choices: [],
						},
					],
				},
			],
		},
	],
});

describe('GetAttemptDataQueryHandler', () => {
	it('a finished attempt is 409, so the client can show its result', async () => {
		await expect(make('u1').handler.execute(query())).rejects.toBeInstanceOf(ConflictException);
	});

	it('a missing attempt is still 404', async () => {
		await expect(make(null).handler.execute(query())).rejects.toBeInstanceOf(NotFoundException);
	});

	it('resolves files with their variants, in fileUrls order, dropping unknown ids', async () => {
		const { handler, getUrls } = make('u1', savedData());

		const result = await handler.execute(query());

		expect(getUrls).toHaveBeenCalledWith({ ids: ['img', 'missing', 'audio', 'q'] });
		const [section] = result.sections;
		expect(section.fileUrls).toEqual(['https://cdn/img.png', 'https://cdn/audio.mp3']);
		expect(section.files).toEqual([
			{ url: 'https://cdn/img.png', variants: urlMap.variants.img.items },
			{ url: 'https://cdn/audio.mp3', variants: [] },
		]);
		const [question] = section.sections[0].questions;
		expect(question.fileUrls).toEqual(['https://cdn/q.png']);
		expect(question.files).toEqual([
			{ url: 'https://cdn/q.png', variants: urlMap.variants.q.items },
		]);
	});
});
