// @ts-check
/**
 * The gift tracker's grid (GH #226): one column per person the giver gives
 * to, each a plain list of gifts. Pure: the Giving tab hands in what it has
 * loaded, and draws the columns as they come (by person, or by stage).
 *
 * - **Who gets a column.** People the giver added; everyone sharing a list
 *   in an open Exchange still to come (or a standing one); and anyone else
 *   with a gift here. Someone in an assigned Exchange isn't listed until
 *   there's a gift for them: the giver gives to one of them, not to all.
 * - **Order.** The giver's own (their person rows' order in the Giving
 *   List), then everyone else by name.
 * - **In a column.** Plans first, then the ones with a "?": Maybes, and
 *   off-list gifts with no stage. A gift keeps its place as its stage
 *   changes, so nothing moves from under a thumb.
 * - **Past.** Given, for an occasion that's over: out of the grid, in a list
 *   of its own.
 */

import { approxTotal } from '$lib/claims/giverView.js';
import { daysLeft } from '$lib/exchange/countdown.js';

/** @typedef {import('./stages.js').Stage} Stage */
/** @typedef {import('./givingList.js').GivingEntry} GivingEntry */
/** @typedef {import('$lib/claims/giverView.js').GivingClaim} GivingClaim */
/** @typedef {import('$lib/claims/giverView.js').GivingMaybe} GivingMaybe */

/**
 * @typedef {object} TrackerGift
 * @property {string} id The claim row, or the Giving List row.
 * @property {'claim' | 'maybe' | 'gift'} kind `maybe`: on their Hush list,
 *   not claimed. `gift`: off-list.
 * @property {string} personKey Its column.
 * @property {string} person
 * @property {string} name
 * @property {Stage | null} stage `null`: not sure yet, a "?" on the name.
 * @property {string} price
 * @property {number} count
 * @property {string} note
 * @property {string | null} exchangeId
 * @property {string | null} href Their list, where it can be claimed or unclaimed.
 * @property {string | null} itemId The item on that list.
 * @property {boolean} removed No longer on their list.
 * @property {GivingClaim | null} claim
 */

/**
 * @typedef {object} TrackerColumn
 * @property {string} key Their Wishlist, or their person row when Hush has none.
 * @property {string | null} rowId Their person row, if they have one.
 * @property {string | null} wishlistId
 * @property {string} name
 * @property {string | null} href Their list.
 * @property {string} colourId What their colour comes from (`personColour`).
 * @property {string[]} exchangeIds The Exchanges their list is in.
 * @property {TrackerGift[]} gifts
 * @property {import('$lib/claims/giverView.js').ApproxTotal} total Of the plans.
 */

/** @param {string} a @param {string} b */
const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' });

/**
 * @param {{
 *   sources: import('$lib/claims/giverView.js').GivingSource[],
 *   claims: GivingClaim[],
 *   maybes: GivingMaybe[],
 *   gifts: GivingEntry[],
 *   people: GivingEntry[],
 *   exchanges: { id: string, date: string | null, timeZone: string | null, mode: import('$lib/records/exchangeSettings.js').ExchangeMode }[],
 *   now: Date,
 *   only?: string | null,
 *   order?: string[] | null
 * }} input `only`: just one Exchange's gifts and people. `order`: column
 *   keys in an order still being saved.
 * @returns {{ columns: TrackerColumn[], past: TrackerGift[] }}
 */
export function trackerGrid({
	sources,
	claims,
	maybes,
	gifts,
	people,
	exchanges,
	now,
	only = null,
	order = null
}) {
	const known = new Map(exchanges.map((e) => [e.id, e]));
	/** @param {string | null} id */
	const over = (id) => {
		const e = id ? known.get(id) : undefined;
		return Boolean(e?.date && daysLeft(e.date, now, e.timeZone) < 0);
	};
	/** Everyone gives to everyone there, and it isn't over. @param {string} id */
	const givesToAll = (id) => known.get(id)?.mode === 'open' && !over(id);

	/** @typedef {Omit<TrackerColumn, 'total'>} Column */
	/** @type {Map<string, Column>} */
	const byKey = new Map();
	/** @param {string} key @param {string} name @returns {Column} */
	const column = (key, name) => {
		let col = byKey.get(key);
		if (!col) {
			col = {
				key,
				rowId: null,
				wishlistId: key.startsWith('l/') ? key : null,
				name,
				href: null,
				colourId: key,
				gifts: [],
				exchangeIds: []
			};
			byKey.set(key, col);
		}
		col.name ||= name;
		return col;
	};

	for (const p of people) column(p.record.wishlistId ?? p.id, p.name).rowId ??= p.id;
	const placed = byKey.size;
	for (const s of sources) {
		const col = column(s.wishlistId, s.person);
		col.name = s.person || col.name;
		col.href = s.href;
		col.colourId = s.slotId ?? col.colourId;
		col.exchangeIds = Object.keys(s.hrefs ?? {});
	}

	/** @type {TrackerGift[]} */
	const past = [];
	/** @type {TrackerGift[]} */
	const unsure = [];
	/** @param {TrackerGift} g @param {boolean} done */
	const place = (g, done) => {
		if (only && g.exchangeId !== only) return;
		if (done) past.push(g);
		else if (!g.stage) unsure.push(g);
		else column(g.personKey, g.person).gifts.push(g);
	};
	for (const c of claims) {
		place(
			{
				id: c.id,
				kind: 'claim',
				personKey: c.wishlistId,
				person: c.person,
				name: c.name,
				stage: c.stage,
				price: c.price,
				count: c.count,
				note: c.note,
				exchangeId: c.exchangeId,
				href: c.href,
				itemId: c.itemId,
				removed: c.removed,
				claim: c
			},
			c.stage === 'given' && c.status === 'given'
		);
	}
	for (const g of gifts) {
		const key = /** @type {string} */ (g.record.personId);
		place(
			{
				id: g.id,
				kind: 'gift',
				personKey: key,
				person: byKey.get(key)?.name || g.record.forName,
				name: g.name,
				stage: g.record.stage,
				price: g.record.price,
				count: 1,
				note: g.record.notes,
				exchangeId: g.record.exchangeId,
				href: null,
				itemId: null,
				removed: false,
				claim: null
			},
			g.record.stage === 'given' && over(g.record.exchangeId)
		);
	}
	for (const m of maybes) {
		place(
			{
				id: m.id,
				kind: 'maybe',
				personKey: m.wishlistId,
				person: m.person,
				name: m.name,
				stage: null,
				price: m.price,
				count: 1,
				note: m.note,
				exchangeId: m.exchangeId,
				href: m.href,
				itemId: m.itemId,
				removed: m.onList === false,
				claim: null
			},
			false
		);
	}
	for (const g of unsure) column(g.personKey, g.person).gifts.push(g);

	const all = [...byKey.values()];
	const rest = all.slice(placed).sort((a, b) => byName(a.name, b.name));
	const sorted = [...all.slice(0, placed), ...rest];
	if (order) {
		const at = new Map(order.map((key, i) => [key, i]));
		sorted.sort((a, b) => (at.get(a.key) ?? order.length) - (at.get(b.key) ?? order.length));
	}
	return {
		columns: sorted
			.filter(
				(c) =>
					c.gifts.length > 0 ||
					(only
						? c.exchangeIds.includes(only) && givesToAll(only)
						: !c.wishlistId || c.exchangeIds.some(givesToAll))
			)
			.map((c) => ({
				...c,
				name: c.name || 'Someone',
				total: approxTotal(c.gifts.filter((g) => g.stage))
			})),
		past
	};
}

/** A gift as it reads in the grid: "Honey ×2", "Hat?". @param {TrackerGift} g */
export const giftLabel = (g) =>
	`${g.name}${g.count > 1 ? ` ×${g.count}` : ''}${g.stage ? '' : '?'}`;

/**
 * The Exchange a gift typed for someone is for: the one the grid is narrowed
 * to, else their next, else none. A Secret Santa counts only when there's
 * already a gift for them in it: they may be someone else's to give to.
 *
 * @param {Pick<TrackerColumn, 'exchangeIds' | 'gifts'>} column
 * @param {{ id: string, mode: import('$lib/records/exchangeSettings.js').ExchangeMode }[]} dates
 *   What's still to come, soonest first.
 * @param {string | null} only
 */
export const exchangeFor = (column, dates, only) =>
	only ??
	dates.find(
		(d) =>
			column.exchangeIds.includes(d.id) &&
			(d.mode === 'open' || column.gifts.some((g) => g.exchangeId === d.id))
	)?.id ??
	null;

/**
 * A gift as typed: "Hat" is a plan, "Hat?" isn't sure yet.
 *
 * @param {string} typed
 * @returns {{ name: string, sure: boolean }}
 */
export function readTyped(typed) {
	const text = typed.trim();
	const name = text.replace(/[\s?]+$/, '');
	return { name, sure: name === text };
}
