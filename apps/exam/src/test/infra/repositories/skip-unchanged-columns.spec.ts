import { ExamPrismaRepositoryImpl } from '../../../infra/repositories/exam.prisma.repository.impl';
import { QuestionPrismaRepositoryImpl } from '../../../infra/repositories/question.prisma.repository.impl';
import { SectionPrismaRepositoryImpl } from '../../../infra/repositories/section.prisma.repository.impl';

jest.mock('@prisma-client/exam', () => ({
	Prisma: { PrismaClientKnownRequestError: class extends Error {} },
}));

const exam = { id: 'e1', version: 3, status: 'PENDING' };

const examRow = {
	id: 'e1',
	version: 3,
	title: 'T',
	duration: 600,
	createdBy: 'mod',
	status: 'PENDING',
	description: null,
	sections: [],
	examTags: [],
};

const sectionRow = {
	id: 's1',
	examId: 'e1',
	parentId: null,
	name: 'n',
	directive: 'd',
	contentType: 'QUESTION',
	childSections: [],
	sectionTags: [],
	sectionFiles: [],
	questions: [],
	exam: exam,
};

const questionRow = {
	id: 'q1',
	sectionId: 's1',
	content: 'c',
	explanation: 'e',
	points: 1,
	type: 'MCQ',
	choices: [],
	questionTags: [],
	questionFiles: [],
	section: { exam: exam },
};

const setup = () => {
	const model = (row: object) => ({
		findUnique: jest.fn().mockResolvedValue(row),
		update: jest.fn().mockResolvedValue({}),
		create: jest.fn().mockResolvedValue({}),
	});
	const tx = {
		exam: model(examRow),
		section: model(sectionRow),
		question: model(questionRow),
		examTag: model({}),
		sectionTag: model({}),
		questionTag: model({}),
	};
	const host = { tx: tx, withTransaction: (run: () => Promise<unknown>) => run() };
	return {
		tx: tx,
		exams: new ExamPrismaRepositoryImpl(host as never),
		sections: new SectionPrismaRepositoryImpl(host as never),
		questions: new QuestionPrismaRepositoryImpl(host as never),
	};
};

const loaded = async <T>(found: Promise<T | null>): Promise<T> => {
	const aggregate = await found;
	if (!aggregate) throw new Error('fixture row was not loaded');
	return aggregate;
};

const updateData = (mock: jest.Mock): Record<string, unknown> =>
	(mock.mock.calls as [{ data: Record<string, unknown> }][])[0][0].data;

describe('repositories write only changed aggregate columns (but always take the exam lock)', () => {
	it('exam: only bumps the version when just a tag changed', async () => {
		const { tx, exams } = setup();
		const aggregate = await loaded(exams.findOne('e1'));
		aggregate.addTag('t1');
		await exams.save(aggregate);
		expect(updateData(tx.exam.update)).toEqual({ version: { increment: 1 } });
		expect(tx.examTag.create).toHaveBeenCalled();
	});

	it('exam: writes the columns when a detail changed', async () => {
		const { tx, exams } = setup();
		const aggregate = await loaded(exams.findOne('e1'));
		aggregate.updateDetails({ title: 'New' });
		await exams.save(aggregate);
		expect(updateData(tx.exam.update)).toMatchObject({ title: 'New', version: { increment: 1 } });
	});

	it('section: skips its own row when unchanged, still bumps the exam version', async () => {
		const { tx, sections } = setup();
		const aggregate = await loaded(sections.findOne('s1'));
		aggregate.addTag('t1');
		await sections.save(aggregate);
		expect(tx.exam.update).toHaveBeenCalledWith({
			where: { id: 'e1', version: 3 },
			data: { version: { increment: 1 } },
		});
		expect(tx.section.update).not.toHaveBeenCalled();
	});

	it('section: writes its row when a detail changed', async () => {
		const { tx, sections } = setup();
		const aggregate = await loaded(sections.findOne('s1'));
		aggregate.updateDetails({ name: null });
		await sections.save(aggregate);
		expect(updateData(tx.section.update)).toMatchObject({ name: null });
	});

	it('question: skips its own row when unchanged, writes it when a detail changed', async () => {
		const { tx, questions } = setup();
		const unchanged = await loaded(questions.findOne('q1'));
		unchanged.addTag('t1');
		await questions.save(unchanged);
		expect(tx.question.update).not.toHaveBeenCalled();
		expect(tx.exam.update).toHaveBeenCalledTimes(1);

		const changed = await loaded(questions.findOne('q1'));
		changed.updateDetails({ explanation: '' });
		await questions.save(changed);
		expect(updateData(tx.question.update)).toMatchObject({ explanation: '' });
	});
});
