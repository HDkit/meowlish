import { RowSnapshots } from './row-snapshots.class';

type Row = { title: string; description: string | null; lockedAt: Date | null };

describe('RowSnapshots', () => {
	const row = (): Row => ({ title: 'T', description: null, lockedAt: new Date(0) });

	it('reports an aggregate it never saw as changed', () => {
		expect(new RowSnapshots<object, Row>().changed({}, row())).toBe(true);
	});

	it('reports an equal row as unchanged, comparing dates by value', () => {
		const snapshots = new RowSnapshots<object, Row>();
		const aggregate = snapshots.remember({}, row());
		expect(snapshots.changed(aggregate, row())).toBe(false);
	});

	it('reports any differing column as changed', () => {
		const snapshots = new RowSnapshots<object, Row>();
		const aggregate = snapshots.remember({}, row());
		expect(snapshots.changed(aggregate, { ...row(), description: '' })).toBe(true);
		expect(snapshots.changed(aggregate, { ...row(), lockedAt: new Date(1) })).toBe(true);
	});
});
