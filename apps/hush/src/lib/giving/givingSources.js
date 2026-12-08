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
 *   accountId: string | null
 * }} input `readList` and `readClaims` answer `null` until loaded.
 * @returns {{
 *   sources: GivingSource[],
 *   dates: Record<string, string | null>,
 *   timeZones: Record<string, string | null>
 * }}
 */
export function givingSources({ exchanges, readList, readClaims, storage, accountId }) {
	/** @type {Map<string, GivingSource & { mine: Map<string, number | null>, given: Set<string>, hrefs: Record<string, string> }>} */
	const byW = new Map();
	/** Ws with a list or Claims not loaded yet: left out until they are. */
	const waiting = new Set();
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
			const items = readList(listId);
			if (!claimRows || !items) {
				waiting.add(wishlistId);
				continue;
			}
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
				const have = new Set(seen.items.map((r) => r.id));
				seen.items = [...seen.items, ...items.filter((r) => !have.has(r.id))];
				if (href) seen.hrefs[ex.id] ??= href;
				continue;
			}
			byW.set(wishlistId, {
				wishlistId,
				person: card?.name ?? '',
				href,
				hrefs: href ? { [ex.id]: href } : {},
				items,
				claimRows,
				mine: counts,
				given: new Set(given)
			});
		}
	}
	const sources = [...byW.values()].filter((s) => !waiting.has(s.wishlistId));
	return { sources, dates, timeZones };
}
