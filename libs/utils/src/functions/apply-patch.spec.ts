import { applyPatch } from './apply-patch';

type Target = { title: string; description: string | null; duration: number };

const target = (): Target => ({ title: 'T', description: 'D', duration: 60 });
const KEYS = ['title', 'description', 'duration'] as const;

describe('applyPatch', () => {
	it('leaves undefined fields as they are', () => {
		const t = target();
		expect(applyPatch(t, {}, KEYS)).toEqual([]);
		expect(t).toEqual(target());
	});

	it('clears a field set to null', () => {
		const t = target();
		expect(applyPatch(t, { description: null }, KEYS)).toEqual(['description']);
		expect(t.description).toBeNull();
	});

	it('sets an empty string instead of ignoring it', () => {
		const t = target();
		expect(applyPatch(t, { title: '' }, KEYS)).toEqual(['title']);
		expect(t.title).toBe('');
	});

	it('does not report a field set to its current value', () => {
		const t = target();
		expect(applyPatch(t, { title: 'T', duration: 90 }, KEYS)).toEqual(['duration']);
	});

	it('ignores keys that are not listed', () => {
		const t = target();
		const patch: Partial<Target> = { title: 'X', duration: 90 };
		expect(applyPatch(t, patch, ['duration'])).toEqual(['duration']);
		expect(t.title).toBe('T');
	});
});
