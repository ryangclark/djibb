// @ts-check
/**
 * `giverView`: what a giver sees of each item on someone's list, derived
 * from the list's items and the rows of its Claims entity (Hush ADR 0003,
 * GH #90, #112, #118). Pure: no djibb, no storage; the clock and the time
 * zone are handed in. S6 rendered claim, Taken and "1 of 2"; S8 renders
 * the rest (Unclaim, given, changed, over-claimed, removed); S9 adds the
 * ✓ lock's view (`lockedView`) and the Giving tab (`givingView`, with a
 * rough `approxTotal`); S13 reuses it.
 *
 * Every state is derived, never set by a giver, and the giftee learns
 * nothing from any of it: they never hold Claims(W), so none of this runs
 * for them.
 *
 * - A claim row is **retracted** when its count is 0, **given** once its
 *   Exchange's occasion date is over (S8: the date is a calendar date,
 *   read in the Exchange's own `Time zone:`, or the viewer's when it has
 *   none; it is over once that calendar has moved past it, so the item
 *   stays taken through the whole day of the party), and **claimed**
 *   until then. A claim made in another Exchange is given when the service
 *   says that Exchange's occasion is over (`ExchangeContext.given`, from the
 *   reconcile's `visible.given`), so last year's gift doesn't make the item
 *   look taken this year; one whose Exchange nobody can tell stays claimed.
 * - An item is **taken** when its owner marked it received, or when its
 *   claimed counts cover a fixed want-count. Only claimed rows count
 *   (GH #112, S8): once the occasion is over a claim is given and the item
 *   reads as wanted again, so a gift given this year doesn't make it look
 *   taken next year. An open-ended item is taken only when its owner
 *   marks it, and reads "Still open · N so far", summed across every
 *   Exchange (GH #90). Claims from every Exchange count: Claims(W) is
 *   shared by all.
 * - **The viewer's own rows** (`mine`) carry the count the viewer last
 *   wrote to each (S8: the service's `visible.myCounts`, from the audit
 *   log, and this screen's own writes since). That count is the truth
 *   for the viewer: a 0 they wrote is their Unclaim (retracted, hidden);
 *   a row that reads anything else was changed by someone else, shows at
 *   the viewer's count (`tampered`), and the next reconcile restores it
 *   for everyone (S7). With no count known (the service down), the row
 *   reads as it is.
 * - **Retracted rows are hidden**: from the viewer's `mine` too. They are
 *   kept apart (`myRetracted`) so claiming again raises the viewer's own
 *   row rather than adding one (`raiseTarget`, GH #118).
 * - **Named claims** (S7): another giver's live claim shows their name
 *   only where the service vouched for it (`ExchangeContext.named`, from
 *   the reconcile's `visible.signed`). A `Signed:` line in the row's own
 *   text is never read: any checker can write one. With the service down,
 *   every claim reads as anonymous, erring toward privacy.
 * - **Over-claimed**: claimed counts above a fixed want-count (GH #118).
 *   Nothing is retracted; claimers read "More claimed than wanted", and
 *   everyone else just reads "Taken".
 * - **Changed since you claimed**: the viewer's own claim saved the item's
 *   name, main link and price; any that no longer match are listed with
 *   their old value (GH #118).
 * - **Removed**: the viewer still has a claimed or given claim on an item
 *   that isn't on the list any more (archived, deleted, or out of the lens
 *   they browse). It is listed after the items, named from its snapshot.
 *   On a standing list (an Exchange with no date) removal means the owner
 *   is done with it: the claim reads given and the item **received**
 *   ("Marked received").
 */

import { stageOf } from '$lib/giving/stages.js';

/** @typedef {import('$lib/wishlist/items.js').Row} Row */
/** @typedef {import('$lib/records/claimRecord.js').ClaimRecord} ClaimRecord */
/** @typedef {import('$lib/records/claimRecord.js').ClaimSnapshot} ClaimSnapshot */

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
 * @property {number} count The count the viewer last wrote (see the header).
 * @property {ClaimStatus} status
 * @property {string} note
 * @property {string | null} exchangeId The Exchange it was made in.
 * @property {ClaimSnapshot | null} snapshot The item as it was when claimed.
 * @property {Changed | null} changed `null`: nothing changed, or no snapshot to tell.
 * @property {boolean} tampered The row reads other than the viewer wrote:
 *   someone else changed it, and a reconcile will put it back.
 */

/**
 * @typedef {object} ItemState
 * @property {string} id The master item id.
 * @property {Row | null} row The item on the list, or `null` when it was removed.
 * @property {string} name The item's name, or its snapshot's when removed.
 * @property {number | null} want The fixed want-count; `null` is open-ended.
 * @property {number} claimed The sum of claimed counts, across Exchanges.
 * @property {number} given The sum of given counts from the viewer's own
 *   Exchange (its occasion is over). They don't count toward taken.
 * @property {number} others Other givers' live claims on it (rows, not
 *   people: an anonymous giver can't be told apart).
 * @property {boolean} received The owner marked it received (or, on a
 *   standing list, removed it while the viewer had a claim).
 * @property {boolean} taken
 * @property {boolean} overClaimed
 * @property {boolean} removed
 * @property {MyClaim[]} mine The viewer's own claimed or given claims on
 *   it, oldest first. Retracted ones are hidden.
 * @property {MyClaim[]} myRetracted The viewer's own retracted rows on it:
 *   never shown, only raised again (`raiseTarget`).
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
 * @property {Record<string, string | null>} [timeZones] Each Exchange →
 *   its Organizer's `Time zone:`, or `null` for none set. The occasion
 *   date is read in that zone, so every giver agrees when it's over.
 * @property {ReadonlySet<string>} [given] Claim rows the service says were
 *   made in another Exchange whose occasion is over (`visible.given`, S8):
 *   given, whatever this screen knows of that Exchange (nothing, usually).
 * @property {string} [timeZone] The fallback for an Exchange with no zone:
 *   the viewer's own; the runtime's zone when absent (the browser's, on a
 *   phone).
 */

/**
 * The calendar date `now` falls on in `timeZone` (the runtime's own zone
 * when absent), as `YYYY-MM-DD`.
 *
 * @param {Date} now
 * @param {string} [timeZone]
 */
export function localDate(now, timeZone) {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(now);
	/** @param {string} type */
	const part = (type) => parts.find((p) => p.type === type)?.value ?? '';
	return `${part('year')}-${part('month')}-${part('day')}`;
}

/**
 * A claim row's status, derived from its count and its Exchange's date:
 * given once that date is over in the Exchange's time zone (the viewer's
 * own when the Organizer set none).
 *
 * @param {ClaimRow} claim
 * @param {ExchangeContext} exchange
 * @param {Date} now
 * @returns {ClaimStatus}
 */
export function claimStatus(claim, exchange, now) {
	if (claim.count <= 0) return 'retracted';
	if (exchange.given?.has(claim.id)) return 'given';
	const ex = claim.record.exchangeId;
	const date = ex ? exchange.dates[ex] : undefined;
	if (!ex || !date) return 'claimed';
	const zone = exchange.timeZones?.[ex] ?? exchange.timeZone;
	return localDate(now, zone) > date ? 'given' : 'claimed';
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
 * @param {ReadonlyMap<string, number | null> | ReadonlySet<string>} mine
 *   The claim ids the viewer wrote, each with the count they last wrote to
 *   it (`null`: not known, read the row). A plain set knows no counts.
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
	/** @type {ReadonlyMap<string, number | null>} */
	const own =
		mine instanceof Map
			? mine
			: new Map([...mine.keys()].map((id) => [id, null]));

	// The viewer's own rows read at the count they wrote (see the header).
	/** @type {(ClaimRow & { tampered?: boolean })[]} */
	const rows = claimRows.map((c) => {
		const wrote = own.get(c.id);
		if (wrote === null || wrote === undefined || wrote === c.count) return c;
		return { ...c, count: Math.max(0, Math.floor(wrote)), tampered: true };
	});

	/** @type {Map<string, (ClaimRow & { tampered?: boolean })[]>} */
	const byItem = new Map();
	for (const c of rows) {
		const list = byItem.get(c.itemId) ?? [];
		list.push(c);
		byItem.set(c.itemId, list);
	}

	/** Made in a known Exchange with no date (a standing list). @param {string | null} ex */
	const standingIn = (ex) => ex !== null && exchange.dates[ex] === null;

	/**
	 * Each claim on its own: on a removed item, one made in a standing
	 * Exchange reads given (the owner is done with it); others as ever.
	 *
	 * @param {ClaimRow} c
	 * @param {boolean} removed The item is gone from the list.
	 */
	const statusOf = (c, removed) => {
		const status = claimStatus(c, exchange, now);
		return removed && status === 'claimed' && standingIn(c.record.exchangeId)
			? 'given'
			: status;
	};

	/**
	 * @param {(ClaimRow & { tampered?: boolean })[]} claims
	 * @param {Row | null} row `null`: the item was removed.
	 * @returns {MyClaim[]}
	 */
	const myClaims = (claims, row) =>
		claims
			.filter((c) => own.has(c.id))
			.map((c) => ({
				id: c.id,
				count: c.count,
				status: statusOf(c, row === null),
				note: c.record.notes,
				exchangeId: c.record.exchangeId,
				snapshot: c.record.snapshot,
				changed: row ? changedSince(c.record, row) : null,
				tampered: c.tampered === true
			}));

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
	/** Others' live claim rows. @param {ClaimRow[]} claims */
	const othersOf = (claims) =>
		claims.filter(
			(c) => !own.has(c.id) && claimStatus(c, exchange, now) === 'claimed'
		).length;

	/** Others' live, vouched-for names. @param {ClaimRow[]} claims */
	const signedBy = (claims) => [
		...new Set(
			claims.flatMap((c) => {
				const name = exchange.named?.[c.id];
				return name &&
					!own.has(c.id) &&
					claimStatus(c, exchange, now) !== 'retracted'
					? [name]
					: [];
			})
		)
	];

	/** @param {MyClaim[]} all */
	const split = (all) => ({
		mine: all.filter((m) => m.status !== 'retracted'),
		myRetracted: all.filter((m) => m.status === 'retracted')
	});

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
			given: givenCount(claims),
			others: othersOf(claims),
			received: row.received,
			taken: row.received || (want !== null && claimed >= want),
			overClaimed: want !== null && claimed > want,
			removed: false,
			...split(myClaims(claims, row)),
			signedBy: signedBy(claims)
		});
	}

	// Removed: the viewer's live claims on items no longer on the list.
	for (const [id, claims] of byItem) {
		if (shown.has(id)) continue;
		const { mine: live } = split(myClaims(claims, null));
		if (live.length === 0) continue;
		// "Marked received" only when every claim of mine on it is a
		// standing list's; a dated one still reads removed (or given).
		const standing = live.every((m) => standingIn(m.exchangeId));
		const first = live.find((m) => m.snapshot);
		out.push({
			id,
			row: null,
			name: first?.snapshot?.name ?? '',
			want: null,
			claimed: claimedCount(claims),
			given: givenCount(claims),
			others: othersOf(claims),
			received: standing,
			taken: false,
			overClaimed: false,
			removed: true,
			mine: live,
			myRetracted: [],
			signedBy: signedBy(claims)
		});
	}
	return out;
}

/**
 * Which of the viewer's own rows a new claim raises, rather than adding a
 * row (GH #118: "claiming again raises your own row"): their live claim on
 * the item, else one they retracted, made in this Exchange with the same
 * note, whose snapshot still matches the item. A different note, another
 * Exchange's claim, or a changed item makes a new row (a row's text can't
 * be edited, so the new note or snapshot needs one). So does a live claim
 * already past Planned in the giver's tracker (`underway`, GH #226): one
 * more isn't bought or given yet. `null`: a new row.
 *
 * @param {ItemState} s
 * @param {string} note The note the giver typed (trimmed).
 * @param {string} exchangeId The viewer's own Exchange.
 * @param {(claimId: string) => boolean} [underway]
 * @returns {{ id: string, count: number } | null} The row and the count
 *   it reads now (0 for a retracted one).
 */
export function raiseTarget(s, note, exchangeId, underway = () => false) {
	if (!s.row) return null;
	const fits = (/** @type {MyClaim} */ m) =>
		m.exchangeId === exchangeId && m.note.trim() === note && !m.changed;
	const live = s.mine.find((m) => m.status === 'claimed' && fits(m) && !underway(m.id));
	if (live) return { id: live.id, count: live.count };
	const back = s.myRetracted.find(fits);
	return back ? { id: back.id, count: 0 } : null;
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
 * say. Plain words (GH #90, #118, #208):
 *
 * - removed: "Removed from the list", "Marked received" or "You gave this";
 * - over-claimed, to a claimer: "More claimed than wanted (2 of 1)";
 * - your own live claim: "You’re getting this" (or "You’re getting 2"),
 *   and "You and 1 other" when someone else is too;
 * - taken: "Taken";
 * - your own claim, given: "You gave this";
 * - open-ended with claims: "Still open · 2 so far";
 * - a fixed count above 1, partly claimed: "1 of 2 claimed".
 *
 * @param {ItemState} s
 */
export function claimLine(s) {
	const live = s.mine.filter((m) => m.status === 'claimed');
	const gave = s.mine.filter((m) => m.status === 'given');
	const sum = (/** @type {MyClaim[]} */ ms) => ms.reduce((n, m) => n + m.count, 0);
	if (s.removed) {
		if (s.received) return 'Marked received';
		return live.length ? 'Removed from the list' : youGave(sum(gave));
	}
	if (live.length) {
		if (s.overClaimed) return `More claimed than wanted (${s.claimed} of ${s.want})`;
		const n = sum(live);
		if (s.others > 0) {
			const others = `${s.others} other${s.others > 1 ? 's' : ''}`;
			return n > 1 ? `You (${n}) and ${others}` : `You and ${others}`;
		}
		return n > 1 ? `You’re getting ${n}` : 'You’re getting this';
	}
	if (s.taken) return 'Taken';
	if (gave.length) return youGave(sum(gave));
	if (s.want === null) return s.claimed > 0 ? `Still open · ${s.claimed} so far` : '';
	if (s.want > 1 && s.claimed > 0) return `${s.claimed} of ${s.want} claimed`;
	return '';
}

/** @param {number} n */
function youGave(n) {
	return n > 1 ? `You gave ${n}` : 'You gave this';
}

/**
 * The list as any other giver reads it: what the ✓ lock shows while it's
 * off (Hush ADR 0005, GH #115, S9). My live claims count among the others
 * (so "Taken", "1 of 2 claimed" and "Still open · 2 so far" read the same
 * either way), nothing says any of them is mine, and the items only my
 * claims bring here (removed from the list) aren't listed at all.
 *
 * @param {ItemState[]} states From `giverView`.
 * @returns {ItemState[]}
 */
export function lockedView(states) {
	return states
		.filter((s) => !s.removed)
		.map((s) => ({
			...s,
			others: s.others + s.mine.filter((m) => m.status === 'claimed').length,
			mine: [],
			myRetracted: []
		}));
}

/**
 * @typedef {object} ApproxPrice
 * @property {number} amount
 * @property {string} symbol The currency symbol it was typed with, or `''`.
 */

/**
 * One number as typed: "1,299" and "1,299.99" (thousands commas), "12,50"
 * (a decimal comma), "1.299,99" (European: the last separator is the
 * decimal one), "1.000.000" (thousands dots). A lone dot is a decimal
 * point, so "1.299" reads as 1.299: a documented limit.
 *
 * @param {string} text
 */
function readAmount(text) {
	const comma = text.lastIndexOf(',');
	const dot = text.lastIndexOf('.');
	if (comma !== -1 && dot !== -1) {
		const decimal = comma > dot ? ',' : '.';
		const thousands = decimal === ',' ? '.' : ',';
		return Number(text.replaceAll(thousands, '').replace(decimal, '.'));
	}
	if (comma !== -1) {
		return Number(
			/^\d{1,3}(?:,\d{3})+$/.test(text) ? text.replaceAll(',', '') : text.replace(',', '.')
		);
	}
	if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(text)) return Number(text.replaceAll('.', ''));
	return Number(text);
}

/** Written currencies Hush knows, longest first. */
const CURRENCY = /R\$|CHF|kr|[$€£¥₹]/;
const CURRENCY_TEXT = String.raw`(?:R\$|CHF|kr|[$€£¥₹])`;

/**
 * A rough amount from an item's `Price:` line, which is free text as typed
 * (Hush ADR 0001): "$40", "about £25", "$20-30" (the middle), "2 for $30"
 * (the number with the currency sign), "CHF 45", or `null` when it holds
 * no number. Limits: "$5 each" isn't multiplied, and a lone "1.299" is a
 * decimal.
 *
 * @param {string} price
 * @returns {ApproxPrice | null}
 */
export function approxPrice(price) {
	const nums = [...price.matchAll(/\d(?:[\d.,]*\d)?/g)];
	if (nums.length === 0) return null;
	const symbol = CURRENCY.exec(price)?.[0] ?? '';
	// With a sign, the number next to it ("2 for $30" is $30).
	const signed = symbol
		? nums.findIndex((n) => {
				const at = /** @type {number} */ (n.index);
				const before = price.slice(0, at);
				const after = price.slice(at + n[0].length);
				return (
					new RegExp(`${CURRENCY_TEXT}\\s*$`).test(before) ||
					new RegExp(`^\\s*${CURRENCY_TEXT}`).test(after)
				);
			})
		: -1;
	const i = Math.max(0, signed);
	const first = readAmount(nums[i][0]);
	if (!Number.isFinite(first)) return null;
	const next = nums[i + 1];
	if (next) {
		const between = price.slice(/** @type {number} */ (nums[i].index) + nums[i][0].length, next.index);
		if (new RegExp(`^\\s*${CURRENCY_TEXT}?\\s*(?:-|–|—|to)\\s*${CURRENCY_TEXT}?\\s*$`, 'i').test(between)) {
			const second = readAmount(next[0]);
			if (Number.isFinite(second)) return { amount: (first + second) / 2, symbol };
		}
	}
	return { amount: first, symbol };
}

/**
 * @typedef {object} ApproxTotal
 * @property {number} amount
 * @property {string | null} symbol `null`: prices in more than one currency.
 * @property {number} priced How many entries had a readable price.
 * @property {number} unpriced How many didn't.
 */

/**
 * A rough total of price × count, marked approximate wherever it's shown
 * (GH #123): prices are free text.
 *
 * @param {{ price: string, count: number }[]} entries
 * @returns {ApproxTotal}
 */
export function approxTotal(entries) {
	let amount = 0;
	let priced = 0;
	let unpriced = 0;
	/** @type {Set<string>} */
	const symbols = new Set();
	for (const e of entries) {
		const p = approxPrice(e.price);
		if (!p) {
			unpriced += 1;
			continue;
		}
		priced += 1;
		amount += p.amount * Math.max(1, e.count);
		if (p.symbol) symbols.add(p.symbol);
	}
	const symbol = symbols.size > 1 ? null : ([...symbols][0] ?? '');
	return { amount, symbol, priced, unpriced };
}

/**
 * "About $55 · 1 without a price", or `''` with nothing priced.
 *
 * @param {ApproxTotal} t
 */
export function totalLine(t) {
	if (t.priced === 0) return '';
	const n = Math.round(t.amount).toLocaleString('en-US');
	// A written currency ("CHF", "kr") takes a space; a sign doesn't.
	const sign = t.symbol && /[a-z]$/i.test(t.symbol) ? `${t.symbol} ` : t.symbol;
	const about = t.symbol === null ? `About ${n}, mixed currencies` : `About ${sign}${n}`;
	return t.unpriced ? `${about} · ${t.unpriced} without a price` : about;
}

/**
 * One Claims(W) the giver can read, with what they know of it, for the
 * Giving tab.
 *
 * @typedef {object} GivingSource
 * @property {string} wishlistId W.
 * @property {string} person Their name, in the latest Exchange that brings W.
 * @property {string | null} href Their list's page there.
 * @property {Record<string, string>} [hrefs] Their list's page in each
 *   Exchange that brings W, by Exchange id.
 * @property {Row[]} items Every item of every list W is brought as.
 * @property {ClaimRow[]} claimRows
 * @property {ReadonlyMap<string, number | null>} mine As for `giverView`.
 * @property {ReadonlySet<string>} given Rows the service says are given.
 */

/**
 * One of my claims, as the Giving tab lists it.
 *
 * @typedef {object} GivingClaim
 * @property {string} id The claim row.
 * @property {string} itemId
 * @property {string} name The item's name now, or its snapshot's.
 * @property {string} price Likewise.
 * @property {number} count
 * @property {string} note
 * @property {ClaimStatus} status `claimed` or `given`.
 * @property {import('$lib/giving/stages.js').Stage} stage The giver's own.
 * @property {boolean} removed The item is gone from their list.
 * @property {string | null} exchangeId
 * @property {string} wishlistId
 * @property {string} person
 * @property {string | null} href
 */

/**
 * @typedef {object} GivingPerson
 * @property {string} wishlistId
 * @property {string} person
 * @property {string | null} href
 * @property {GivingClaim[]} claims My claims for them not yet at Given.
 * @property {ApproxTotal} total
 */

/**
 * @typedef {object} GivingMaybe
 * @property {string} id The Giving List row.
 * @property {string} wishlistId
 * @property {string} itemId
 * @property {string} name The item's name now, or as saved.
 * @property {string} price Likewise.
 * @property {string} person
 * @property {string | null} href Their list's page, or `null` when I can't
 *   read it now (no way to claim it from here).
 * @property {boolean | null} onList Still on their list; `null`: can't tell.
 */

/**
 * The Giving tab (Hush ADR 0005 GH #123, S9): everything I've claimed, for
 * everyone, in every Exchange, grouped by person with a rough total; then
 * my Maybes. Every claim's state comes from `giverView`, read with every
 * Exchange's date I know, so last year's claims read given.
 *
 * - **People**: my claimed (live) claims, one group per W, alphabetical.
 *   Claims(W) is shared by every Exchange that brings W, so each claim is
 *   listed once however many Exchanges I share with them.
 * - **Stage** (GH #226): the one I set, else from the claim's own state
 *   (`stageOf`). It alone says what's under People and what's under Given.
 * - **Given**: my gifts at Given, apart and out of the totals.
 * - **Maybes**: rows of my own Giving List whose item I have no live
 *   (claimed) claim on. Someone else's claim doesn't hide one, nor does my
 *   given one from another year, and a Maybe changes nothing for anyone
 *   else: it never touches Claims(W). Unclaiming brings it back. "Claim"
 *   opens their list in the Exchange it was saved in, while that Exchange
 *   still brings W; else the newest one that does.
 *
 * @param {{
 *   sources: GivingSource[],
 *   maybes: import('$lib/giving/givingList.js').GivingEntry[],
 *   stages?: ReadonlyMap<string, import('$lib/giving/stages.js').Stage>,
 *   dates: Record<string, string | null>,
 *   timeZones: Record<string, string | null>,
 *   timeZone?: string,
 *   now: Date
 * }} input
 * @returns {{ people: GivingPerson[], given: GivingClaim[], maybes: GivingMaybe[] }}
 */
export function givingView({ sources, maybes, stages = new Map(), dates, timeZones, timeZone, now }) {
	/** @type {GivingPerson[]} */
	const people = [];
	/** @type {GivingClaim[]} */
	const given = [];
	/** Items I have a claim still to give on: `<W> <item>`. */
	const claimedItems = new Set();
	const seen = new Set();
	for (const src of sources) {
		if (seen.has(src.wishlistId)) continue;
		seen.add(src.wishlistId);
		const states = giverView(
			src.items,
			src.claimRows,
			{ id: '', dates, timeZones, timeZone, given: src.given },
			now,
			src.mine
		);
		/** @type {GivingClaim[]} */
		const live = [];
		for (const s of states) {
			for (const m of s.mine) {
				const stage = stageOf(stages.get(m.id), m.status);
				if (m.status === 'claimed' || stage !== 'given') claimedItems.add(`${src.wishlistId} ${s.id}`);
				const claim = {
					id: m.id,
					itemId: s.id,
					name: s.row ? s.row.name : (m.snapshot?.name ?? s.name),
					price: s.row ? s.row.fields.price : (m.snapshot?.price ?? ''),
					count: m.count,
					note: m.note,
					status: m.status,
					stage,
					removed: s.removed,
					exchangeId: m.exchangeId,
					wishlistId: src.wishlistId,
					person: src.person,
					href: src.href
				};
				(stage === 'given' ? given : live).push(claim);
			}
		}
		if (live.length) {
			people.push({
				wishlistId: src.wishlistId,
				person: src.person,
				href: src.href,
				claims: live,
				total: approxTotal(live)
			});
		}
	}
	people.sort((a, b) => a.person.localeCompare(b.person, undefined, { sensitivity: 'base' }));

	/** @type {GivingMaybe[]} */
	const outMaybes = [];
	for (const m of maybes) {
		const { wishlistId, itemId } = m.record;
		if (!wishlistId || !itemId) continue;
		if (claimedItems.has(`${wishlistId} ${itemId}`)) continue;
		const src = sources.find((s) => s.wishlistId === wishlistId) ?? null;
		const row = src?.items.find((r) => r.id === itemId) ?? null;
		outMaybes.push({
			id: m.id,
			wishlistId,
			itemId,
			name: row ? row.name : m.name,
			price: row ? row.fields.price : m.record.price,
			person: src?.person || m.record.forName,
			href:
				(m.record.exchangeId ? src?.hrefs?.[m.record.exchangeId] : undefined) ??
				src?.href ??
				null,
			onList: src ? Boolean(row) : null
		});
	}
	return { people, given, maybes: outMaybes };
}
