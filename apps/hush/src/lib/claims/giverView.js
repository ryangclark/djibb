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
 *   claimed counts, plus the given counts from the viewer's own Exchange,
 *   cover a fixed want-count. So an item doesn't read as wanted again the
 *   day after this Exchange's occasion, while a gift given in an older
 *   Exchange still doesn't make it look taken this year (ADR 0003, GH
 *   #112). An open-ended item is taken only when its owner marks it (GH
 *   #90). Claims from every Exchange count: Claims(W) is shared by all.
 * - **The viewer's own claim at 0** still reads as theirs and claimed
 *   (`zeroed`). A `checker` can change any row's count (djibb can't tell
 *   rows apart by author). The service restores a count someone else
 *   changed at the next reconcile (S7), and the screen asks for one when
 *   it sees a zeroed row; until S8 gives the viewer their own Unclaim, a 0
 *   on the viewer's own row is someone else's doing, so it is shown as the
 *   claim it is about to be again. (S8 revisits this: once the viewer can
 *   retract, a 0 they wrote is theirs, and "mine" can't tell the two.)
 * - **Named claims** (S7): another giver's live claim shows their name
 *   only where the service vouched for it (`ExchangeContext.named`, from
 *   the reconcile's `visible.signed`). A `Signed:` line in the row's own
 *   text is never read: any checker can write one. With the service down,
 *   every claim reads as anonymous, erring toward privacy.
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
 * @property {boolean} zeroed The row reads 0, but it's the viewer's own:
 *   counted as 1 and still claimed (see the header).
 */

/**
 * @typedef {object} ItemState
 * @property {string} id The master item id.
 * @property {Row | null} row The item on the list, or `null` when it was removed.
 * @property {string} name The item's name, or its snapshot's when removed.
 * @property {number | null} want The fixed want-count; `null` is open-ended.
 * @property {number} claimed The sum of claimed counts, across Exchanges.
 * @property {number} given The sum of given counts from the viewer's own
 *   Exchange (its occasion has passed); they still count toward taken.
 * @property {boolean} received The owner marked it received.
 * @property {boolean} taken
 * @property {boolean} overClaimed
 * @property {boolean} removed
 * @property {MyClaim[]} mine The viewer's own claims on it, oldest first.
 * @property {string[]} signedBy The names on other givers' live claims,
 *   once each, oldest first: only those the service vouched for.
 */

/**
 * @typedef {object} ExchangeContext
 * @property {string} id The viewer's own Exchange.
 * @property {Record<string, string | null>} dates Each Exchange the viewer
 *   knows → its occasion date (`YYYY-MM-DD`), or `null` for none (a standing
 *   list). An Exchange not here is unknown: its claims stay claimed.
 * @property {Record<string, string>} [named] Claim row id → the signer's
 *   name, for the claims the service vouched as signed in this Exchange.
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
	// The viewer's own rows read at 0 count as 1 (see the header).
	const rows = claimRows.map((c) =>
		mine.has(c.id) && c.count <= 0 ? { ...c, count: 1, zeroed: true } : c
	);
	/** @param {ClaimRow & { zeroed?: boolean }} c */
	const zeroedOf = (c) => c.zeroed === true;

	/** @type {Map<string, (ClaimRow & { zeroed?: boolean })[]>} */
	const byItem = new Map();
	for (const c of rows) {
		const list = byItem.get(c.itemId) ?? [];
		list.push(c);
		byItem.set(c.itemId, list);
	}

	/**
	 * @param {(ClaimRow & { zeroed?: boolean })[]} claims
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
						row && status !== 'retracted' ? changedSince(c.record, row) : null,
					zeroed: zeroedOf(c)
				};
			});

	/** @param {ClaimRow[]} claims */
	const claimedCount = (claims) =>
		claims.reduce(
			(n, c) =>
				claimStatus(c, exchange, now) === 'claimed' ? n + c.count : n,
			0
		);
	/** Given, in the viewer's own Exchange. @param {ClaimRow[]} claims */
	const givenCount = (claims) =>
		claims.reduce(
			(n, c) =>
				c.record.exchangeId === exchange.id &&
				claimStatus(c, exchange, now) === 'given'
					? n + c.count
					: n,
			0
		);

	/** Others' live, vouched-for names. @param {ClaimRow[]} claims */
	const signedBy = (claims) => [
		...new Set(
			claims.flatMap((c) => {
				const name = exchange.named?.[c.id];
				return name &&
					!mine.has(c.id) &&
					claimStatus(c, exchange, now) !== 'retracted'
					? [name]
					: [];
			})
		)
	];

	/** @type {ItemState[]} */
	const out = [];
	const shown = new Set();
	for (const row of items) {
		const id = resolveMaster(row.id);
		shown.add(id);
		const claims = byItem.get(id) ?? [];
		const want = row.want.count;
		const claimed = claimedCount(claims);
		const given = givenCount(claims);
		out.push({
			id,
			row,
			name: row.name,
			want,
			claimed,
			given,
			received: row.received,
			taken: row.received || (want !== null && claimed + given >= want),
			overClaimed: want !== null && claimed + given > want,
			removed: false,
			mine: myClaims(claims, row),
			signedBy: signedBy(claims)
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
			given: givenCount(claims),
			received: false,
			taken: false,
			overClaimed: false,
			removed: true,
			mine: own,
			signedBy: signedBy(claims)
		});
	}
	return out;
}

/**
 * Who else is getting it, by name, or `''`: "Claimed by Aunt May",
 * "Claimed by May and Joe", "Claimed by May, Joe and Bea". Only names the
 * service vouched for (`signedBy`); anonymous claims aren't counted here.
 *
 * @param {ItemState} s
 */
export function namedLine(s) {
	const names = s.signedBy;
	if (names.length === 0) return '';
	const list =
		names.length === 1
			? names[0]
			: `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
	return `Claimed by ${list}`;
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
	const covered = s.claimed + s.given;
	if (s.overClaimed) return `More claimed than wanted (${covered} of ${s.want})`;
	if (live.length) {
		const n = live.reduce((sum, m) => sum + m.count, 0);
		return n > 1 ? `You’re getting ${n}` : 'You’re getting this';
	}
	if (s.taken) return 'Taken';
	if (s.want === null) return s.claimed > 0 ? `Still open · ${s.claimed} so far` : '';
	if (s.want > 1 && covered > 0) return `${covered} of ${s.want} claimed`;
	return '';
}
