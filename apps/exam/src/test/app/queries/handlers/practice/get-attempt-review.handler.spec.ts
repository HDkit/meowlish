import { GetAttemptReviewQueryHandler } from '../../../../../app/queries/handlers/practice/get-attempt-review.handler';
import { GetAttemptReviewQuery } from '../../../../../app/queries/practice/exam.get-attempt-review.query';
import { type DetailedAttemptReviewData } from '../../../../../domain/read-models/practice/attempt-review.read-model';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';

const urlMap = {
	urls: { img: 'https://cdn/img.png', pdf: 'https://cdn/doc.pdf' },
	variants: {
		img: {
			items: [
				{ width: 320, url: 'https://cdn/img-320.webp' },
				{ width: 640, url: 'https://cdn/img-640.webp' },
			],
		},
	},
};

const review = (): DetailedAttemptReviewData => ({
	responses: [],
	startedAt: new Date(0),
	endedAt: new Date(1),
	durationLimit: 60,
	sections: [
		{
			id: 's1',
			directive: '',
			order: 0,
			type: 'READING',
			fileUrls: ['pdf', 'gone'],
			files: [],
			sections: [],
			questions: [
				{
					id: 'q1',
					content: '',
					points: 1,
					type: 'MULTIPLE_CHOICE',
					order: 0,
					fileUrls: ['gone', 'img'],
					files: [],
					choices: [],
					tags: [],
				},
			],
		},
	],
});

const make = (data: DetailedAttemptReviewData | null, getUrls = jest.fn(() => of(urlMap))) => {
	const repo = { getAttemptReview: jest.fn().mockResolvedValue(data) };
	const handler = new GetAttemptReviewQueryHandler(
		repo as never,
		{ getService: () => ({ getUrls: getUrls }) } as never,
	);
	handler.onModuleInit();
	return handler;
};

const query = () => new GetAttemptReviewQuery({ attemptId: 'a1' });

describe('GetAttemptReviewQueryHandler', () => {
	it('a missing attempt is 404', async () => {
		await expect(make(null).execute(query())).rejects.toBeInstanceOf(NotFoundException);
	});

	it('resolves files with their variants, in fileUrls order, dropping unknown ids', async () => {
		const result = await make(review()).execute(query());

		const [section] = result.sections;
		expect(section.fileUrls).toEqual(['https://cdn/doc.pdf']);
		expect(section.files).toEqual([{ url: 'https://cdn/doc.pdf', variants: [] }]);
		const [question] = section.questions;
		expect(question.fileUrls).toEqual(['https://cdn/img.png']);
		expect(question.files).toEqual([
			{ url: 'https://cdn/img.png', variants: urlMap.variants.img.items },
		]);
	});

	it('is 503 when file-service fails', async () => {
		const handler = make(
			review(),
			jest.fn(() => throwError(() => new Error('down'))),
		);
		await expect(handler.execute(query())).rejects.toBeInstanceOf(ServiceUnavailableException);
	});
});
