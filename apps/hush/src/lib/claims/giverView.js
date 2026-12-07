// @ts-check
/**
 * `giverView`: what a giver sees of each item on someone's list, derived
 * from the list's items and the rows of its Claims entity (Hush ADR 0003,
 * GH #90, #112, #118). Pure: no djibb, no clock, no storage. S6 renders
 * claim, Taken and "1 of 2" from it; S8, S9 and S13 render the rest.
 *
 * Every state is derived, never set by a giver, and the giftee learns
 * nothing from any of it: they never hold Claims(W), so none of this runs
 * for them.
 *
 * - A claim row is **retracted** when its count is 0, **given** once its
 *   Exchange's occasion date has passed, and **claimed** until then. A
 *   claim whose Exchange (or date) the viewer doesn't know stays claimed.
 * - An item is **taken** when its owner marked it received, or when its
 *   claimed (not given, not retracted) counts cover a fixed want-count. An
 *   open-ended item is taken only when its owner marks it (GH #90). Claims
 *   from every Exchange count: Claims(W) is shared by all of them.
 * - **Over-claimed**: claimed counts above a fixed want-count (GH #118).
 *   Nothing is retracted; the givers sort it out.
 * - **Changed since you claimed**: the viewer's own claim saved the item's
 *   name, main link and price; any that no longer match are listed with
 *   their old value (GH #118).
 * - **Removed**: the viewer still has a claimed or given claim on an item
 *   that isn't on the list any more (archived, deleted, or out of the lens
 *   they browse). It is listed after the items, named from its snapshot.
 */

/** @typedef {import('$lib/wishlist/items.js').Row} Row */
/** @typedef {import('$lib/records/claimRecord.js').ClaimRecord} ClaimRecord */

/**
 * One row of Claims(W)'s Claims section.
 *
 * @typedef {object} ClaimRow
 * @property {string} id
 * @property {string} itemId The master Wishlist item it claims (the row's `name`).
 * @property {number} count How many this giver is getting; 0 is retracted.
 * @property {ClaimRecord} record
 */

/**
 * @typedef {'claimed' | 'given' | 'retracted'} ClaimStatus
 */

/**
 * @typedef {object} Changed What no longer matches the claim's snapshot:
 *   each key present holds the value the item had when claimed.
 * @property {string} [name]
 * @property {string} [link]
 * @property {string} [price]
 */

/**
 * The viewer's own claim on an item.
 *
 * @typedef {object} MyClaim
 * @property {string} id
 * @property {number} count
 * @property {ClaimStatus} status
 * @property {string} note
 * @property {Changed | null} changed `null`: nothing changed, or no snapshot to tell.
 */

/**
 * @typedef {object} ItemState
 * @property {string} id The master item id.
 * @property {Row | null} row The item on the list, or `null` when it was removed.
 * @property {string} name The item's name, or its snapshot's when removed.
 * @property {number | null} want The fixed want-count; `null` is open-ended.
 * @property {number} claimed The sum of claimed counts, across Exchanges.
 * @property {boolean} received The owner marked it received.
 * @property {boolean} taken
 * @property {boolean} overClaimed
 * @property {boolean} removed
 * @property {MyClaim[]} mine The viewer's own claims on it, oldest first.
 */

/**
 * @typedef {object} ExchangeContext
 * @property {string} id The viewer's own Exchange.
 * @property {Record<string, string | null>} dates Each Exchange the viewer
 *   knows → its occasion date (`YYYY-MM-DD`), or `null` for none (a standing
 *   list). An Exchange not here is unknown: its claims stay claimed.
 */

/**
 * The calendar date `now` falls on, as `YYYY-MM-DD` (UTC). The Exchange's
 * own time zone ("on the day", GH #125) is S8's refinement.
 *
 * @param {Date} now
 */
function today(now) {
	return now.toISOString().slice(0, 10);
}

/**
 * A claim row's status, derived from its count and its Exchange's date.
 *
 * @param {ClaimRow} claim
 * @param {ExchangeContext} exchange
 * @param {Date} now
 * @returns {ClaimStatus}
 */
export function claimStatus(claim, exchange, now) {
	if (claim.count <= 0) return 'retracted';
	const ex = claim.record.exchangeId;
	const date = ex ? exchange.dates[ex] : undefined;
	return date && today(now) > date ? 'given' : 'claimed';
}

/**
 * What changed since the claim's snapshot, or `null`.
 *
 * @param {ClaimRecord} record
 * @param {Row} row
 * @returns {Changed | null}
 */
function changedSince(record, row) {
	const snap = record.snapshot;
	if (!snap) return null;
	/** @type {Changed} */
	const out = {};
	if (snap.name !== row.name.trim()) out.name = snap.name;
	if (snap.link !== (row.fields.links[0] ?? '').trim()) out.link = snap.link;
	if (snap.price !== row.fields.price.trim()) out.price = snap.price;
	return Object.keys(out).length ? out : null;
}

/**
 * @param {Row[]} items The list the giver browses, in its order.
 * @param {ClaimRow[]} claimRows Every row of Claims(W)'s Claims section.
 * @param {ExchangeContext} exchange
 * @param {Date} now
 * @param {ReadonlySet<string>} mine The claim ids the viewer wrote.
 * @param {(itemId: string) => string} [resolveMaster] A browsed item's
 *   master Wishlist item id. The identity until lenses (S14).
 * @returns {ItemState[]}
 */
export function giverView(
	items,
	claimRows,
	exchange,
	now,
	mine,
	resolveMaster = (id) => id
) {
	/** @type {Map<string, ClaimRow[]>} */
	const byItem = new Map();
	for (const c of claimRows) {
		const list = byItem.get(c.itemId) ?? [];
		list.push(c);
		byItem.set(c.itemId, list);
	}

	/**
	 * @param {ClaimRow[]} claims
	 * @param {Row | null} row
	 * @returns {MyClaim[]}
	 */
	const myClaims = (claims, row) =>
		claims
			.filter((c) => mine.has(c.id))
			.map((c) => {
				const status = claimStatus(c, exchange, now);
				return {
					id: c.id,
					count: c.count,
					status,
					note: c.record.notes,
					changed:
						row && status !== 'retracted' ? changedSince(c.record, row) : null
				};
			});

	/** @param {ClaimRow[]} claims */
	const claimedCount = (claims) =>
		claims.reduce(
			(n, c) =>
				claimStatus(c, exchange, now) === 'claimed' ? n + c.count : n,
			0
		);

	/** @type {ItemState[]} */
	const out = [];
	const shown = new Set();
	for (const row of items) {
		const id = resolveMaster(row.id);
		shown.add(id);
		const claims = byItem.get(id) ?? [];
		const want = row.want.count;
		const claimed = claimedCount(claims);
		out.push({
			id,
			row,
			name: row.name,
			want,
			claimed,
			received: row.received,
			taken: row.received || (want !== null && claimed >= want),
			overClaimed: want !== null && claimed > want,
			removed: false,
			mine: myClaims(claims, row)
		});
	}

	// Removed: the viewer's live claims on items no longer on the list.
	for (const [id, claims] of byItem) {
		if (shown.has(id)) continue;
		const own = myClaims(claims, null).filter((m) => m.status !== 'retracted');
		if (own.length === 0) continue;
		const first = claims.find((c) => mine.has(c.id) && c.record.snapshot);
		out.push({
			id,
			row: null,
			name: first?.record.snapshot?.name ?? '',
			want: null,
			claimed: claimedCount(claims),
			received: false,
			taken: false,
			overClaimed: false,
			removed: true,
			mine: own
		});
	}
	return out;
}

/**
 * The short status line a giver reads on an item, or `''` for nothing to
 * say. Plain words (GH #90, #118):
 *
 * - your own live claim: "You’re getting this" (or "You’re getting 2");
 * - over-claimed: "More claimed than wanted (2 of 1)";
 * - taken: "Taken";
 * - a fixed count above 1, partly claimed: "1 of 2 claimed";
 * - open-ended with claims: "Still open · 2 so far".
 *
 * @param {ItemState} s
 */
export function claimLine(s) {
	const live = s.mine.filter((m) => m.status === 'claimed');
	if (s.overClaimed) return `More claimed than wanted (${s.claimed} of ${s.want})`;
	if (live.length) {
		const n = live.reduce((sum, m) => sum + m.count, 0);
		return n > 1 ? `You’re getting ${n}` : 'You’re getting this';
	}
	if (s.taken) return 'Taken';
	if (s.want === null) return s.claimed > 0 ? `Still open · ${s.claimed} so far` : '';
	if (s.want > 1 && s.claimed > 0) return `${s.claimed} of ${s.want} claimed`;
	return '';
}
