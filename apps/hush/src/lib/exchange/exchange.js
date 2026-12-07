// @ts-check
/**
 * The Exchange screens' pure parts (S4, issue #132): the people grid read
 * from the Exchange List's live store, a new participant slot, join links
 * and their share text, finding a person's Exchanges, and the plain words
 * for every service refusal.
 */

import { isExchangeDescription } from '$lib/records/exchangeSettings.js';

/**
 * What the Exchange sheet edits: the lasting name and the settings.
 *
 * @typedef {{ name: string, settings: import('$lib/records/exchangeSettings.js').ExchangeSettings }} ExchangeDraft
 */

/**
 * @typedef {object} PersonCard
 * @property {string} id The slot's item id.
 * @property {string} name Their display name in this Exchange.
 * @property {boolean} you
 * @property {boolean | null} joined `null` unless the caller organizes it.
 * @property {string | null} listId The list they share here: the display
 *   pointer the service writes on their item (Hush ADR 0003 §Owner proof).
 */

/**
 * One participant, for their list's page: their name here and the list
 * they share, or `null` when they're not (or no longer) on the Exchange.
 *
 * @param {Record<string, any>} data The Exchange List's key → value store.
 * @param {string} slotId
 * @returns {{ name: string, listId: string | null } | null}
 */
export function personOf(data, slotId) {
	const el = data[slotId];
	if (!el || el.type !== 'item' || el.time_deleted) return null;
	return {
		name: typeof el.name === 'string' ? el.name : '',
		listId:
			typeof el.references_entity_id === 'string'
				? el.references_entity_id
				: null
	};
}

/**
 * Where a person's list opens: under their Exchange, by their card's id.
 *
 * @param {string} exchangeId
 * @param {string} slotId
 */
export function personHref(exchangeId, slotId) {
	const suffix = (/** @type {string} */ id) => id.slice(id.indexOf('/') + 1);
	return `/exchanges/${suffix(exchangeId)}/people/${suffix(slotId)}`;
}

/**
 * The people grid: every live slot, alphabetical, all alike (Hush ADR 0005
 * GH #122). Sections made on djibb.com are walked in place.
 *
 * @param {Record<string, any>} data The Exchange List's key → value store.
 * @param {string} listId
 * @param {{ mySlotId: string | null, slots: { slotId: string, joined: boolean }[] | null }} view
 * @returns {PersonCard[]}
 */
export function peopleCards(data, listId, view) {
	const joined = view.slots
		? new Map(view.slots.map((s) => [s.slotId, s.joined]))
		: null;
	/** @type {PersonCard[]} */
	const cards = [];
	const seen = new Set();
	/** @param {string[] | undefined} refs */
	const walk = (refs) => {
		for (const ref of refs ?? []) {
			const el = data[ref];
			if (!el || el.time_deleted || seen.has(ref)) continue;
			seen.add(ref);
			if (el.type === 'group') walk(el.child_element_refs);
			else if (el.type === 'item') {
				cards.push({
					id: el.id,
					name: el.name,
					you: el.id === view.mySlotId,
					joined: joined ? (joined.get(el.id) ?? false) : null,
					listId:
						typeof el.references_entity_id === 'string'
							? el.references_entity_id
							: null
				});
			}
		}
	};
	walk(data[listId]?.child_element_refs);
	return cards.sort((a, b) =>
		a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
	);
}

/**
 * A new participant slot, ready for `createListItem`: a plain item named
 * for the person, as this Exchange calls them (GH #83).
 *
 * @param {{ id: string, listId: string, name: string, now: Date }} input
 */
export function newSlotItem({ id, listId, name, now }) {
	const at = now.toISOString();
	return {
		id,
		type: /** @type {const} */ ('item'),
		name: name.trim(),
		description: '',
		parent_element_ref: listId,
		references_entity_id: null,
		time_created: at,
		time_updated: at,
		time_deleted: null,
		value: { target_value: 1, max_value: 1, value: 0, unit: '' },
		version: 0
	};
}

/**
 * A join link. The code rides in the fragment, which browsers never send to
 * a server, so it stays out of logs and `Referer` headers.
 *
 * @param {string} origin Hush's origin.
 * @param {string} code
 */
export function joinUrl(origin, code) {
	return `${origin.replace(/\/$/, '')}/join#${code}`;
}

/**
 * What the share sheet says with a link: that it is for one person (GH
 * #117).
 *
 * @param {string} slot
 * @param {string} exchange The Exchange's title.
 */
export function shareText(slot, exchange) {
	return `This link is just for ${slot}, to join ${exchange} on Hush. Please don’t pass it on.`;
}

const JOIN_KEY = 'hush:join';

/**
 * The join code this tab is working on. A code in the URL fragment wins and
 * is kept in this tab's session storage, so it survives the trip through
 * sign-in; the page then clears the fragment from the address bar.
 *
 * @param {string} hash `location.hash`
 * @param {Pick<Storage, 'getItem' | 'setItem'>} session
 * @returns {string | null}
 */
export function takeJoinCode(hash, session) {
	const fromUrl = hash.replace(/^#/, '').trim();
	if (fromUrl) {
		session.setItem(JOIN_KEY, fromUrl);
		return fromUrl;
	}
	return session.getItem(JOIN_KEY);
}

/** @param {Pick<Storage, 'removeItem'>} session */
export function forgetJoinCode(session) {
	session.removeItem(JOIN_KEY);
}

/**
 * @typedef {import('$lib/service/HushServiceClient.js').RefusalReason} RefusalReason
 */

/**
 * Why Hush won't share a List filed in a djibb.com Workspace (GH #204).
 * A djibb List can move between Workspaces but never out of one, so the
 * way forward is a Hush Wishlist, which isn't filed.
 */
export const IN_WORKSPACE =
	'This list is in a djibb.com workspace, so Hush can’t keep what’s claimed on it secret. Share a Hush Wishlist instead.';

/** Why claims are off for a List filed in a Workspace after it was shared. */
export const CLAIMS_OFF_WORKSPACE =
	'It’s in a djibb.com workspace, so Hush can’t keep what’s claimed on it secret. Its owner can start a new Hush Wishlist in My List and share that instead.';

/** My List, when the person's Wishlist is in a djibb.com Workspace. */
export const FILED_WISHLIST =
	'Your list is in a djibb.com workspace, so Hush can’t keep what’s claimed on it secret, and it can’t be shared in an exchange. Start a new Hush Wishlist to share instead. We’ll copy your items over, and this list stays on djibb.com as it is.';

/**
 * Plain words for a service refusal, or for a failure that isn't one
 * (`null`).
 *
 * @param {RefusalReason | null} reason
 * @param {Record<string, string>} detail
 * @param {{ organizer?: string }} context
 */
export function refusalMessage(reason, detail, { organizer } = {}) {
	const askOrganizer = organizer
		? `Ask ${organizer} for a new one`
		: 'Ask the person who sent it for a new one';
	switch (reason) {
		case 'used':
			return `Someone has already joined with this link. Each link is for one person. ${askOrganizer} if it was meant for you.`;
		case 'elsewhere':
			return `You’ve already joined this exchange as ${detail.slot || 'someone else'}. If this link is for someone else, they need to open it signed in as themselves.`;
		case 'invalid-link':
			return `This link doesn’t work any more. It may have been replaced by a newer one. ${askOrganizer}.`;
		case 'closed':
			return 'This exchange isn’t taking new people right now.';
		case 'not-found':
			return 'This exchange can’t be found. It may have been deleted.';
		case 'not-member':
			return 'You’re not part of this exchange.';
		case 'not-organizer':
			return 'Only the organizer can do that.';
		case 'joined':
			return 'This person has already joined, so their link has been used.';
		case 'gone':
			return 'This person isn’t in the exchange any more.';
		case 'busy':
			return 'Lots happening at once. Please try again.';
		case 'slow-down':
			return 'That’s a lot of tries in a short time. Wait a minute, then try again.';
		case 'cant-edit':
			return 'You can only share a list you can edit.';
		case 'not-joined':
			return 'Take your place in this exchange first, then share your list.';
		case 'not-shareable':
			return 'That isn’t a wishlist, so it can’t be shared here.';
		case 'giftee':
			return 'This is your own list here, so what’s claimed on it stays hidden from you.';
		case 'not-keeper':
			return 'Only someone who looks after this list can ask to see what’s claimed.';
		case 'not-linked':
			return 'This list isn’t part of this exchange any more.';
		case 'in-workspace':
			return IN_WORKSPACE;
		case 'claims-off':
			return detail.why === 'workspace'
				? `Claims are off for this list. ${CLAIMS_OFF_WORKSPACE}`
				: 'Claims are off for this list until it’s shared here.';
		default:
			return 'Something went wrong. Check your connection and try again.';
	}
}

/** @param {string} accountId */
const rememberedKey = (accountId) => `hush:exchanges:${accountId}`;

/**
 * @param {Pick<Storage, 'getItem'>} storage
 * @param {string} accountId
 * @returns {string[]}
 */
function remembered(storage, accountId) {
	try {
		const ids = JSON.parse(storage.getItem(rememberedKey(accountId)) ?? '[]');
		return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
	} catch {
		return [];
	}
}

/**
 * Remember an Exchange on this device (made or joined here), so it shows
 * before djibb's catalogs catch up.
 *
 * @param {Pick<Storage, 'getItem' | 'setItem'>} storage
 * @param {string} accountId
 * @param {string} listId
 */
export function rememberExchange(storage, accountId, listId) {
	const ids = remembered(storage, accountId);
	if (!ids.includes(listId)) ids.push(listId);
	storage.setItem(rememberedKey(accountId), JSON.stringify(ids));
}

/**
 * @typedef {object} FindExchangesInput
 * @property {string} accountId
 * @property {Pick<Storage, 'getItem' | 'setItem'>} storage
 * @property {() => Promise<{ id: string, type: string }[]>} owned
 *   The caller's own catalog (`GET /entities`).
 * @property {() => Promise<{ id: string, type: string }[]>} shared
 *   Lists shared with the caller (`GET /a/<suffix>/shared`).
 * @property {(id: string) => Promise<ListSummary | null>} readList
 *   A List's name and description, or `null` when it's gone or unreadable.
 */

/** @typedef {{ name: string, description: string }} ListSummary */
/** @typedef {ListSummary & { id: string }} FoundExchange */

/** Candidates read at once. */
const BATCH = 4;

/**
 * A person's Exchanges: the Lists they own or that are shared with them
 * whose description carries `Hush: exchange`, plus the ones this device
 * remembers. A remembered one that reads as gone is forgotten.
 *
 * @param {FindExchangesInput} input
 * @returns {Promise<FoundExchange[]>}
 */
export async function findExchanges({
	accountId,
	storage,
	owned,
	shared,
	readList
}) {
	const [mine, theirs] = await Promise.all([owned(), shared()]);
	const candidates = [
		...new Set([
			...remembered(storage, accountId),
			...[...mine, ...theirs].filter((e) => e.type === 'list').map((e) => e.id)
		])
	];
	/** @type {FoundExchange[]} */
	const found = [];
	for (let i = 0; i < candidates.length; i += BATCH) {
		const batch = candidates.slice(i, i + BATCH);
		const lists = await Promise.all(batch.map(readList));
		batch.forEach((id, j) => {
			const list = lists[j];
			if (list && isExchangeDescription(list.description)) {
				found.push({ id, ...list });
			}
		});
	}
	storage.setItem(
		rememberedKey(accountId),
		JSON.stringify(found.map((e) => e.id))
	);
	return found;
}
