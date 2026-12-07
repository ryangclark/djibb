// @ts-check
/**
 * Claims(W) as a giver's client reads and writes it (Hush ADR 0003): the
 * rows of its Claims section, a new claim row, and this device's memory of
 * which claims are the viewer's own. Pure: the screen hands in the store
 * and the storage.
 *
 * A giver is a narrowed `checker` on Claims(W): they can read it, append a
 * row and change a row's count, nothing else. So a claim's whole
 * description lands at creation, and djibb refuses any rename, text edit
 * or archive (GH #98).
 */

import { formatClaimRecord, parseClaimRecord } from '$lib/records/claimRecord.js';

/** @typedef {import('./giverView.js').ClaimRow} ClaimRow */
/** @typedef {import('$lib/records/claimRecord.js').ClaimSnapshot} ClaimSnapshot */
/** @typedef {import('$lib/records/exchangeSettings.js').Signing} Signing */

/** The name of the section claims live in; the service made it. */
export const CLAIMS_SECTION = 'Claims';

/**
 * The Claims section's id, or `null` until it has synced. Only the
 * service (the owner) can name sections, so the name is trustworthy.
 *
 * @param {Record<string, any>} data Claims(W)'s key → value store.
 * @param {string} claimsId
 * @returns {string | null}
 */
export function claimsSectionOf(data, claimsId) {
	for (const ref of data[claimsId]?.child_element_refs ?? []) {
		const el = data[ref];
		if (el?.type === 'group' && !el.time_deleted && el.name === CLAIMS_SECTION) {
			return el.id;
		}
	}
	return null;
}

/**
 * Every live row of the Claims section, oldest first. A row whose count
 * isn't a number reads as 0 (retracted).
 *
 * Rows are found by their own `parent_element_ref`, not the section's
 * `child_element_refs`: djibb doesn't bump a group's version when an item
 * is appended to it (GH #206), so an incremental pull never re-sends the
 * section and its child list goes stale on every client but the writer's,
 * while the row itself does arrive. A checker can't reparent a row, so its
 * parent is fixed at creation.
 *
 * @param {Record<string, any>} data
 * @param {string} claimsId
 * @returns {ClaimRow[]}
 */
export function claimRows(data, claimsId) {
	const section = claimsSectionOf(data, claimsId);
	if (!section) return [];
	/** @type {(ClaimRow & { at: string })[]} */
	const rows = [];
	for (const el of Object.values(data)) {
		if (
			!el ||
			el.type !== 'item' ||
			el.time_deleted ||
			el.parent_element_ref !== section
		)
			continue;
		const value = Number(el.value?.value);
		rows.push({
			id: el.id,
			itemId: typeof el.name === 'string' ? el.name : '',
			count: Number.isFinite(value) && value > 0 ? Math.floor(value) : 0,
			record: parseClaimRecord(el.description),
			at: String(el.time_created ?? '')
		});
	}
	return rows
		.sort((a, b) =>
			a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
		)
		.map(({ at: _at, ...row }) => row);
}

/**
 * @typedef {object} NewClaim
 * @property {string} id A fresh item id.
 * @property {string} sectionId The Claims section.
 * @property {string} wishlistId W: the master Wishlist.
 * @property {string} itemId The master item claimed.
 * @property {number} count How many this giver is getting, at least 1.
 * @property {string} note
 * @property {string} exchangeId The giver's own Exchange.
 * @property {Signing} sign When it gets signed: the Exchange's default.
 * @property {ClaimSnapshot} snapshot The item as the giver sees it now.
 * @property {Date} now
 */

/**
 * A claim row, ready for `createListItem` (Hush ADR 0003 §A claim row):
 * `name` is the master item id, `references_entity_id` is W, the count is
 * the Quantity's `value`, and the description carries the note, the
 * Exchange, the signing and the snapshot. No `Signed:` line: only the
 * service writes that (GH #114).
 *
 * @param {NewClaim} claim
 */
export function newClaimItem({
	id,
	sectionId,
	wishlistId,
	itemId,
	count,
	note,
	exchangeId,
	sign,
	snapshot,
	now
}) {
	const at = now.toISOString();
	return {
		id,
		type: /** @type {const} */ ('item'),
		name: itemId,
		description: formatClaimRecord({
			notes: note,
			exchangeId,
			sign,
			signed: null,
			snapshot,
			extra: []
		}),
		parent_element_ref: sectionId,
		references_entity_id: wishlistId,
		time_created: at,
		time_updated: at,
		time_deleted: null,
		// `value` is the count; `target_value` is unused (1), so the row
		// never reads as "done" on djibb.com because of it.
		value: { target_value: 1, value: Math.max(1, Math.floor(count)), unit: '' },
		version: 0
	};
}

/**
 * The snapshot a claim saves: the item's name, main link and price now.
 *
 * @param {import('$lib/wishlist/items.js').Row} row
 * @returns {ClaimSnapshot}
 */
export function snapshotOf(row) {
	return {
		name: row.name.trim(),
		link: (row.fields.links[0] ?? '').trim(),
		price: row.fields.price.trim()
	};
}

/**
 * Ask the service to sign a named claim (`Sign: now`, GH #114) once it has
 * reached djibb. The claim itself is the giver's own write and never waits
 * on this. The service answers `not-found` until the row (and its audit
 * entry) is there, so that one answer is retried, a few times with
 * growing waits; anything else (the service down, a refusal) stops at
 * once. Either way the claim stays anonymous until the next reconcile
 * signs it, erring toward privacy.
 *
 * @param {() => Promise<unknown>} sign
 * @param {{ delays?: number[], sleep?: (ms: number) => Promise<void> }} [opts]
 * @returns {Promise<boolean>} Whether the service signed it.
 */
export async function signWhenLanded(
	sign,
	{
		delays = [500, 1000, 2000, 4000],
		sleep = (ms) => new Promise((r) => setTimeout(r, ms))
	} = {}
) {
	for (let attempt = 0; ; attempt++) {
		try {
			await sign();
			return true;
		} catch (err) {
			const notYet = /** @type {any} */ (err)?.reason === 'not-found';
			if (!notYet || attempt >= delays.length) return false;
			await sleep(delays[attempt]);
		}
	}
}

/** @param {string} accountId */
const mineKey = (accountId) => `hush:claims:${accountId}`;

/**
 * Which claim rows are the viewer's own (GH #114, S7). The service's
 * answer (`visible.mine[claimsId]`, read from Claims(W)'s audit log and
 * given only to its author) is the truth for every row its log knows
 * (`visible.known[claimsId]`). A row this device wrote that the log doesn't
 * know yet is still on its way to djibb, so the device cache and this
 * screen's claims count for those. Without an answer (the service down, or
 * not yet back), the cache stands in for all: offline only.
 *
 * @param {{ mine: readonly string[], known: readonly string[] } | undefined} answer
 * @param {Pick<Storage, 'getItem'>} storage
 * @param {string | null} accountId
 * @param {ReadonlySet<string>} session The ids claimed on this screen.
 * @returns {Set<string>}
 */
export function mineOf(answer, storage, accountId, session) {
	const cached = accountId ? myClaimIds(storage, accountId) : new Set();
	if (!answer) return new Set([...cached, ...session]);
	const known = new Set(answer.known);
	return new Set([
		...answer.mine,
		...[...cached, ...session].filter((id) => !known.has(id))
	]);
}

/**
 * The count the viewer last wrote to each of their own rows (S8), for
 * `giverView`: this screen's own writes first (newer than any answer),
 * then the service's (`visible.myCounts[claimsId]`, from the audit log),
 * else `null`: not known, so the row reads as it is (the service down, or
 * a row it hasn't seen yet).
 *
 * @param {ReadonlySet<string>} mine From `mineOf`.
 * @param {Readonly<Record<string, number>> | undefined} answered
 * @param {ReadonlyMap<string, Write>} writes This screen's own writes.
 * @returns {Map<string, number | null>}
 */
export function writtenCounts(mine, answered, writes) {
	return new Map(
		[...mine].map((id) => [id, writes.get(id)?.count ?? answered?.[id] ?? null])
	);
}

/**
 * One count this screen wrote to a row, and when, as a number that only
 * grows (`seq`), so a reply can tell which writes it may speak for.
 *
 * @typedef {{ count: number, seq: number }} Write
 */

/**
 * This screen's writes still worth trusting over a fresh answer from the
 * service. A write made after the answer's request was sent (`seq` above
 * `sentAt`) always stays: the answer can't have seen it, and the row may
 * not show it yet either. An older one stays only while the row still
 * reads it (applied here, maybe not yet in the audit log the answer came
 * from); one the row no longer reads was refused by djibb and rolled
 * back, or overwritten since, and the answer speaks for it now.
 *
 * @param {ReadonlyMap<string, Write>} writes
 * @param {readonly ClaimRow[]} rows
 * @param {number} sentAt The latest `seq` when the request was sent.
 * @returns {Map<string, Write>}
 */
export function pendingWrites(writes, rows, sentAt) {
	const reads = new Map(rows.map((r) => [r.id, r.count]));
	return new Map(
		[...writes].filter(([id, w]) => w.seq > sentAt || reads.get(id) === w.count)
	);
}

/**
 * The Quantity a claim row's count is written as (the same shape
 * `newClaimItem` creates it with).
 *
 * @param {number} count
 */
export function claimQuantity(count) {
	return { target_value: 1, value: Math.max(0, Math.floor(count)), unit: '' };
}

/**
 * The claim ids this device has written for the account. A cache, never
 * the truth: the service's "which claims are mine" (S7, `mineOf`) is, and
 * this is read only when that answer isn't there. Only ids are kept,
 * nothing about the item or the person.
 *
 * @param {Pick<Storage, 'getItem'>} storage
 * @param {string} accountId
 * @returns {Set<string>}
 */
export function myClaimIds(storage, accountId) {
	try {
		const ids = JSON.parse(storage.getItem(mineKey(accountId)) ?? '[]');
		return new Set(
			Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
		);
	} catch {
		return new Set();
	}
}

/**
 * @param {Pick<Storage, 'getItem' | 'setItem'>} storage
 * @param {string} accountId
 * @param {string} claimId
 */
export function rememberClaim(storage, accountId, claimId) {
	const ids = myClaimIds(storage, accountId);
	ids.add(claimId);
	storage.setItem(mineKey(accountId), JSON.stringify([...ids]));
}

/** @param {string} accountId */
const keptKey = (accountId) => `hush:kept:${accountId}`;

/**
 * The claims on removed items the viewer said they're "Still giving"
 * (GH #118, S8), on this device. Only a display choice: it quiets the
 * "Removed from the list" warning and changes nothing in Claims(W) (a
 * giver can't edit a claim's text, and the claim already stands). Ids
 * only.
 *
 * @param {Pick<Storage, 'getItem'>} storage
 * @param {string} accountId
 * @returns {Set<string>}
 */
export function keptClaimIds(storage, accountId) {
	try {
		const ids = JSON.parse(storage.getItem(keptKey(accountId)) ?? '[]');
		return new Set(
			Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
		);
	} catch {
		return new Set();
	}
}

/**
 * @param {Pick<Storage, 'getItem' | 'setItem'>} storage
 * @param {string} accountId
 * @param {string} claimId
 */
export function keepClaim(storage, accountId, claimId) {
	const ids = keptClaimIds(storage, accountId);
	ids.add(claimId);
	storage.setItem(keptKey(accountId), JSON.stringify([...ids]));
}
