// @ts-check
/**
 * What the Giving tab knows of each Claims(W), gathered from every
 * Exchange's reconcile answer (S9): which rows are mine and the counts I
 * wrote, which the service says are given, who the list is for, and the
 * list itself. Pure: the screen hands in what it has loaded so far, and
 * `givingView` (`giverView.js`) turns the result into the tab.
 *
 * Claims(W) is shared by every Exchange that brings W (Hush ADR 0003), so
 * each W is one source, named as in the newest Exchange (the caller passes
 * them newest first), with what every Exchange's answer said merged in.
 * W can be brought as different lists (a lens here, W itself there), so
 * its items are every one of those lists' items, and it waits until all of
 * them have loaded: a claim on an item only one of them shows never reads
 * as removed (and so, on a standing list, given). `hrefs` keeps their page
 * in each Exchange, for a Maybe saved in a particular one.
 */

import { personHref } from '$lib/exchange/exchange.js';
import { mineOf, writtenCounts } from '$lib/claims/claims.js';
import { emptyItemFields } from '$lib/records/itemFields.js';

/** @typedef {import('$lib/claims/giverView.js').GivingSource} GivingSource */
/** @typedef {import('$lib/claims/giverView.js').ClaimRow} ClaimRow */
/** @typedef {import('$lib/wishlist/items.js').Row} Row */

/**
 * @typedef {object} GivingExchange
 * @property {string} id
 * @property {string | null} date
 * @property {string | null} timeZone
 * @property {import('$lib/exchange/exchange.js').PersonCard[]} people
 * @property {import('$lib/service/HushServiceClient.js').ExchangeView | null} view
 *   Its reconcile answer, or `null` until (or unless) it comes.
 */

/**
 * @param {{
 *   exchanges: GivingExchange[],
 *   readList: (listId: string) => Row[] | null,
 *   readClaims: (claimsId: string) => ClaimRow[] | null,
 *   storage: Pick<Storage, 'getItem'>,
 *   accountId: string | null,
 *   settled?: boolean
 * }} input `readList` and `readClaims` answer `null` until loaded.
 *   `settled`: every reconcile has answered and a grace period has passed;
 *   from then on a W is shown from whatever of it did load.
 * @returns {{
 *   sources: GivingSource[],
 *   dates: Record<string, string | null>,
 *   timeZones: Record<string, string | null>,
 *   waiting: boolean
 * }} `waiting`: someone is left out because their list hasn't loaded.
 */
export function givingSources({
	exchanges,
	readList,
	readClaims,
	storage,
	accountId,
	settled = false
}) {
	/** @type {Map<string, GivingSource & { mine: Map<string, number | null>, given: Set<string>, hrefs: Record<string, string> }>} */
	const byW = new Map();
	/** Ws with a list or Claims not loaded yet: left out until they are, or until settled. */
	const waiting = new Set();
	/** W → the Exchanges whose list for W didn't load: nothing is judged removed by them. */
	/** @type {Map<string, Set<string>>} */
	const unread = new Map();
	/** @type {Record<string, string | null>} */
	const dates = {};
	/** @type {Record<string, string | null>} */
	const timeZones = {};
	for (const ex of exchanges) {
		dates[ex.id] = ex.date;
		timeZones[ex.id] = ex.timeZone;
		const visible = ex.view?.visible;
		if (!visible) continue;
		for (const [listId, { claimsId, wishlistId }] of Object.entries(visible.claims)) {
			const claimRows = readClaims(claimsId);
			if (!claimRows) {
				// Nothing to show for W without its Claims, settled or not.
				waiting.add(wishlistId);
				continue;
			}
			const loaded = readList(listId);
			if (!loaded) {
				waiting.add(wishlistId);
				unread.set(wishlistId, (unread.get(wishlistId) ?? new Set()).add(ex.id));
			}
			const items = loaded ?? [];
			const card = ex.people.find((p) => p.listId === listId && !p.you) ?? null;
			const href = card ? personHref(ex.id, card.id) : null;
			const answered = visible.mine?.[claimsId];
			const mine = mineOf(
				answered ? { mine: answered, known: visible.known?.[claimsId] ?? [] } : undefined,
				storage,
				accountId,
				new Set()
			);
			const counts = writtenCounts(mine, visible.myCounts?.[claimsId], new Map());
			const given = visible.given?.[claimsId] ?? [];
			const seen = byW.get(wishlistId);
			if (seen) {
				for (const [id, n] of counts) if (seen.mine.get(id) == null) seen.mine.set(id, n);
				for (const id of given) seen.given.add(id);
				// Every list W is brought as counts: an item only in the
				// older Exchange's lens is still on "their list" there.
				// S14 (GH #142): this dedupes by the row's own id, which is
				// only right while every list's items carry W's own ids. A
				// lens has its own item ids, so once `resolveMaster` is real
				// this must dedupe (and `giverView` match) by master id.
				const have = new Set(seen.items.map((r) => r.id));
				seen.items = [...seen.items, ...items.filter((r) => !have.has(r.id))];
				if (href) seen.hrefs[ex.id] ??= href;
				continue;
			}
			byW.set(wishlistId, {
				wishlistId,
				person: card?.name ?? '',
				href,
				slotId: card?.id ?? null,
				hrefs: href ? { [ex.id]: href } : {},
				items,
				claimRows,
				mine: counts,
				given: new Set(given)
			});
		}
	}
	/** @type {GivingSource[]} */
	const sources = [];
	for (const s of byW.values()) {
		if (!waiting.has(s.wishlistId)) {
			sources.push(s);
			continue;
		}
		// Settled (every reconcile answered, and a grace period): a list
		// that still hasn't loaded (deleted, or unreadable now) doesn't take
		// the whole person with it. Claims made in its Exchange stand in by
		// their snapshot instead of reading as removed: only lists that
		// loaded say what's gone.
		const missing = unread.get(s.wishlistId);
		if (!settled || !missing) continue;
		const have = new Set(s.items.map((r) => r.id));
		const standIns = [];
		for (const c of s.claimRows) {
			if (have.has(c.itemId) || !c.record.exchangeId || !missing.has(c.record.exchangeId)) continue;
			have.add(c.itemId);
			standIns.push(standIn(c));
		}
		sources.push({ ...s, items: [...s.items, ...standIns] });
	}
	return { sources, dates, timeZones, waiting: waiting.size > 0 };
}

/**
 * An item known only from a claim's snapshot, for a list that didn't load.
 *
 * @param {ClaimRow} c
 * @returns {Row}
 */
function standIn(c) {
	const snap = c.record.snapshot;
	return {
		id: c.itemId,
		name: snap?.name ?? '',
		description: '',
		fields: { ...emptyItemFields(), price: snap?.price ?? '', links: snap?.link ? [snap.link] : [] },
		want: { count: 1 },
		quantity: { target_value: 1, max_value: 1, value: 0, unit: '' },
		received: false
	};
}
