/**
 * Applies a partial update to `target` and returns the keys whose value actually changed.
 *
 * Each key in `patch` is read as a three-state value: `undefined` leaves the field as it is, `null`
 * clears it (when the field's type allows null), and anything else sets it. An empty string is a
 * value like any other: an aggregate that refuses it must say so before calling this.
 */
export function applyPatch<T extends object, K extends keyof T>(
	target: T,
	patch: { [P in K]?: T[P] },
	keys: readonly K[],
): K[] {
	const changed: K[] = [];
	for (const key of keys) {
		const value = patch[key];
		if (value === undefined || Object.is(value, target[key])) continue;
		target[key] = value;
		changed.push(key);
	}
	return changed;
}
