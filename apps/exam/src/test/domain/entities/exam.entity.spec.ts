import { Exam } from '../../../domain/entities/exam.entity';
import { ExamStatus } from '../../../enums/exam-status.enum';
import { BadRequestException } from '@nestjs/common';

const newExam = (duration = 600) =>
	new Exam({
		title: 't',
		duration: duration,
		createdBy: 'mod',
		status: ExamStatus.Pending,
		description: null,
		sections: [],
		tags: [],
	});

describe('Exam duration (C14)', () => {
	it.each([0, -60, 1.5])('rejects duration %p on create', duration => {
		expect(() => newExam(duration)).toThrow(BadRequestException);
	});

	it.each([0, -60, 1.5])('rejects duration %p on update', duration => {
		const exam = newExam();
		expect(() => exam.updateDetails({ duration: duration })).toThrow(BadRequestException);
		expect(exam.duration).toBe(600);
	});

	it('accepts a positive duration on update', () => {
		const exam = newExam();
		exam.updateDetails({ duration: 1200 });
		expect(exam.duration).toBe(1200);
	});
});

describe('Exam.updateDetails partial update', () => {
	const withDescription = () => {
		const exam = newExam();
		exam.updateDetails({ description: 'd' });
		return exam;
	};

	it('leaves fields that are undefined as they are', () => {
		const exam = withDescription();
		exam.updateDetails({});
		expect(exam).toMatchObject({ title: 't', duration: 600, description: 'd' });
	});

	it('clears the description with null and with an empty string sets it to empty', () => {
		const exam = withDescription();
		exam.updateDetails({ description: '' });
		expect(exam.description).toBe('');
		exam.updateDetails({ description: null });
		expect(exam.description).toBeNull();
	});

	it.each(['', '   '])('refuses a blank title %p instead of ignoring it', title => {
		const exam = newExam();
		expect(() => exam.updateDetails({ title: title })).toThrow(BadRequestException);
		expect(exam.title).toBe('t');
	});

	it('raises no event for a details update', () => {
		const exam = newExam();
		exam.updateDetails({ title: 'new' });
		expect(exam.getUncommittedEvents()).toHaveLength(0);
	});
});
