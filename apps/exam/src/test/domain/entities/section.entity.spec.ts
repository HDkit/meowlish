import { ExamId } from '../../../domain/entities/exam.entity';
import { Section, SectionChild } from '../../../domain/entities/section.entity';
import { ExamStatus } from '../../../enums/exam-status.enum';
import { SectionType } from '../../../enums/section-type.enum';
import { ConflictException } from '@nestjs/common';

const newSection = (children: string[] = []) =>
	new Section({
		id: 's1',
		examId: new ExamId('e1', 1),
		examStatus: ExamStatus.Pending,
		contentType: SectionType.Question,
		name: 'n',
		directive: 'd',
		children: children.map((id, i) => new SectionChild(id, i)),
		tags: [],
		fileIds: [],
	});

describe('Section.updateDetails partial update', () => {
	it('clears the name with null and sets the directive to an empty string', () => {
		const section = newSection();
		section.updateDetails({ name: null, directive: '' });
		expect(section).toMatchObject({ name: null, directive: '' });
	});

	it('leaves undefined fields as they are', () => {
		const section = newSection();
		section.updateDetails({});
		expect(section).toMatchObject({ name: 'n', directive: 'd', contentType: SectionType.Question });
	});

	it('accepts the current content type re-sent while the section has children', () => {
		const section = newSection(['q1']);
		section.updateDetails({ contentType: SectionType.Question, directive: 'new' });
		expect(section.directive).toBe('new');
	});

	it('refuses a new content type while the section has children', () => {
		const section = newSection(['q1']);
		expect(() => section.updateDetails({ contentType: SectionType.Section })).toThrow(
			ConflictException,
		);
	});
});
