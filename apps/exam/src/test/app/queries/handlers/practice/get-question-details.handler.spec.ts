import { GetQuestionDetailsQueryHandler } from '../../../../../app/queries/handlers/practice/get-question-details.handler';
import { GetQuestionDetailsQuery } from '../../../../../app/queries/practice/exam.get-question-details.query';
import { type DetailedQuestionInfo } from '../../../../../domain/read-models/practice/detailed-question.read-model';
import { NotFoundException } from '@nestjs/common';
import { of } from 'rxjs';

const urlMap = {
	urls: { img: 'https://cdn/img.png', audio: 'https://cdn/audio.mp3' },
	variants: { img: { items: [{ width: 320, url: 'https://cdn/img-320.webp' }] } },
};

const question = (): DetailedQuestionInfo => ({
	id: 'q1',
	content: '',
	type: 'MULTIPLE_CHOICE',
	explanation: '',
	points: 1,
	fileUrls: ['missing', 'img', 'audio'],
	files: [],
	sectionContext: [
		{ content: 'directive', fileUrls: ['audio'], files: [] },
		{ fileUrls: ['missing'], files: [] },
	],
});

const make = (data: DetailedQuestionInfo | null) => {
	const repo = { getDetailedQuestionInfo: jest.fn().mockResolvedValue(data) };
	const getUrls = jest.fn().mockReturnValue(of(urlMap));
	const handler = new GetQuestionDetailsQueryHandler(
		repo as never,
		{ getService: () => ({ getUrls: getUrls }) } as never,
	);
	handler.onModuleInit();
	return { handler: handler, getUrls: getUrls };
};

const query = () => new GetQuestionDetailsQuery({ questionId: 'q1' });

describe('GetQuestionDetailsQueryHandler', () => {
	it('a missing question is 404', async () => {
		await expect(make(null).handler.execute(query())).rejects.toBeInstanceOf(NotFoundException);
	});

	it('resolves files with their variants, in fileUrls order, dropping unknown ids', async () => {
		const { handler, getUrls } = make(question());

		const result = await handler.execute(query());

		expect(getUrls).toHaveBeenCalledWith({ ids: ['missing', 'img', 'audio'] });
		expect(result.fileUrls).toEqual(['https://cdn/img.png', 'https://cdn/audio.mp3']);
		expect(result.files).toEqual([
			{ url: 'https://cdn/img.png', variants: urlMap.variants.img.items },
			{ url: 'https://cdn/audio.mp3', variants: [] },
		]);
		expect(result.sectionContext).toEqual([
			{
				content: 'directive',
				fileUrls: ['https://cdn/audio.mp3'],
				files: [{ url: 'https://cdn/audio.mp3', variants: [] }],
			},
			{ fileUrls: [], files: [] },
		]);
	});
});
