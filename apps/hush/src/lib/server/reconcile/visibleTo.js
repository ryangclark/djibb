// @ts-check
/**
 * `visibleTo`: which derived ids a caller may hold, pure over a snapshot.
 *
 * - **Claims ids** for every *other* participant's Wishlist in the
 *   Exchange, never one the caller is a giftee of (ADR 0003 §Discovery,
 *   GH #112: W's giftees are the accounts bound to the participants who
 *   brought W).
 * - **The caller's own inbox** id, and nobody else's (ADR 0005).
 *
 * Only the roster's bindings count (ADR 0002 GH #112), and only entities
 * the service owns: an id is handed out only after its owner check passed,
 * so a giver never writes a claim into an entity someone else owns. A
 * caller with no binding gets nothing.
 */

/**
 * @typedef {object} Visible
 * @property {string[]} claims Claims entity ids, sorted.
 * @property {string | null} inbox
 */

/**
 * @param {import('./snapshot.js').Snapshot} snapshot
 * @param {string} caller The caller's account id (from `whoIs`).
 * @returns {Visible}
 */
export function visibleTo(snapshot, caller) {
	const { bindings, claims, inboxes, serviceAccountId } = snapshot;
	if (!bindings.some((b) => b.accountId === caller))
		return { claims: [], inbox: null };

	/** Wishlists the caller is a giftee of: they brought it. */
	const own = new Set(
		bindings.flatMap((b) =>
			b.accountId === caller && b.wishlistId ? [b.wishlistId] : []
		)
	);

	/** @param {import('./snapshot.js').DerivedEntity | undefined} d */
	const owned = (d) =>
		d?.entity?.rules.authorized_accounts[serviceAccountId]?.role === 'owner'
			? d.id
			: null;

	const ids = new Set();
	for (const b of bindings) {
		if (!b.wishlistId || own.has(b.wishlistId)) continue;
		const id = owned(claims[b.wishlistId]);
		if (id) ids.add(id);
	}

	return { claims: [...ids].sort(), inbox: owned(inboxes[caller]) };
}
