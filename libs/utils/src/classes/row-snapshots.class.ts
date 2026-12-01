/**
 * Remembers the row each aggregate was loaded from, so a repository's `save()` can tell whether
 * the aggregate's own columns changed and skip rewriting them.
 *
 * The comparison is between two rows built by the same mapper (`toOrm(aggregate)` at load time and
 * at save time), so nothing in the aggregate has to mark fields dirty, and a mutation that forgets
 * to is still written. Aggregates are held weakly: a repository can keep one instance for its whole
 * lifetime.
 */
export class RowSnapshots<A extends object, R extends object> {
	private readonly rows = new WeakMap<A, R>();

	/** Records `row` as the stored state of `aggregate` and returns the aggregate. */
	remember(aggregate: A, row: R): A {
		this.rows.set(aggregate, row);
		return aggregate;
	}

	/** True when `row` differs from the remembered one, or nothing was remembered for `aggregate`. */
	changed(aggregate: A, row: R): boolean {
		const before = this.rows.get(aggregate);
		if (!before) return true;
		const keys = new Set([...Object.keys(before), ...Object.keys(row)]) as Set<keyof R>;
		for (const key of keys) if (!sameValue(before[key], row[key])) return true;
		return false;
	}
}

function sameValue(a: unknown, b: unknown): boolean {
	if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
	return Object.is(a, b);
}
