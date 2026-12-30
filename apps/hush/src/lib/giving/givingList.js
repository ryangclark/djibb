// @ts-check
/**
 * The giver's own Giving List (Hush ADR 0005 GH #123, S9): where their
 * Maybes and their gift tracker's stages (GH #226) live. It is theirs, not
 * the service's: they own it, it is in no Workspace, it has no other
 * members, and Hush never shares it. So nothing in it reaches Claims(W),
 * another giver or a giftee, and a Maybe marks nothing as taken.
 *
 * Found like the Wishlist (Hush ADR 0002 GH #125): the List in the owner's
 * own catalog (`GET /entities`) whose description carries `Hush: giving`,
 * remembered per account on this device. Unlike the Wishlist, it is never
 * adopted by name.
 *
 * **Being in your catalog isn't enough** (`privateGivingList`). djibb's
 * `transferOwnership` needs no consent, so someone can make a marked List,
 * add you, hand it to you and stay on as admin; or an admin of one of your
 * Lists can add the marker. So a List is used only while it is provably
 * private: you are its one and only member, as owner; nobody is invited;
 * it is in no Workspace; nobody else can read it by default; and it carries
 * exactly one `Hush:` kind, `giving`. That is checked when it's found, each
 * time a remembered one is opened, and again before every write
 * (`verifyGivingList`). One that fails is quietly forgotten (never
 * deleted), and the next Maybe goes into a fresh one.
 *
 * No sections: a ListGroup can't be added to an existing List (GH #97), so
 * a row's kind comes from its own lines (`GivingRow`), never its section.
 */

import { hushMarkerKinds } from '$lib/records/hushMarker.js';
import { emptyGivingRow, formatGivingRow, givingRowKind, parseGivingRow } from '$lib/records/givingRow.js';

/** @typedef {import('$lib/records/givingRow.js').GivingRow} GivingRow */
/** @typedef {import('./stages.js').Stage} Stage */

export const GIVING_KIND = 'giving';
/** The name a new Giving List gets, as djibb.com shows it to its owner. */
export const GIVING_NAME = 'Giving';
export const GIVING_NOTE =
	'Kept by Hush (hush.gifts): gifts you’re thinking about. Only you can see this list.';
/** Candidates read at once while searching. */
const BATCH = 4;

/** @param {string} accountId */
const storageKey = (accountId) => `hush:giving:${accountId}`;

/**
 * @param {Pick<Storage, 'setItem'>} storage
 * @param {string} accountId
 * @param {string} listId
 */
export function rememberGivingList(storage, accountId, listId) {
	storage.setItem(storageKey(accountId), listId);
}

/**
 * Stop using the remembered Giving List on this device. Nothing is deleted.
 *
 * @param {Pick<Storage, 'removeItem'>} storage
 * @param {string} accountId
 */
export function forgetGivingList(storage, accountId) {
	storage.removeItem(storageKey(accountId));
}

/**
 * The finding, making and checking a screen needs, for one tab (S9):
 *
 * - `locate`: find it, never make it. "None" is remembered for the session,
 *   so a screen that opens with no Giving List doesn't scan the whole
 *   catalog again; making one clears that.
 * - `forWrite`: the List to write a Maybe to, checked just now
 *   (`verifyGivingList`): the one in hand if it's still private, else
 *   another found by search, else a new one. One making at a time, so two
 *   quick Maybes make one List. Throws when djibb can't be reached to check.
 *
 * @param {{
 *   find: (accountId: string) => Promise<string | null>,
 *   verify: (accountId: string, listId: string) => Promise<'ok' | 'bad' | 'unknown'>,
 *   make: (accountId: string) => Promise<string>,
 *   forget: (accountId: string) => void
 * }} deps
 */
export function givingLookup({ find, verify, make, forget }) {
	/** Accounts known to have no Giving List, this session. */
	const none = new Set();
	/** @type {Map<string, Promise<string>>} */
	const making = new Map();

	/** @param {string} accountId */
	async function locate(accountId) {
		const pending = making.get(accountId);
		if (pending) return pending;
		if (none.has(accountId)) return null;
		const id = await find(accountId);
		if (!id) none.add(accountId);
		return id;
	}

	/** @param {string} accountId */
	function makeOnce(accountId) {
		let pending = making.get(accountId);
		if (!pending) {
			pending = make(accountId).finally(() => making.delete(accountId));
			making.set(accountId, pending);
			none.delete(accountId);
		}
		return pending;
	}

	/**
	 * @param {string} accountId
	 * @param {string | null} current The List in hand, if any.
	 * @returns {Promise<string>}
	 */
	async function forWrite(accountId, current) {
		const pending = making.get(accountId);
		if (pending) return pending;
		if (current) {
			const v = await verify(accountId, current);
			if (v === 'ok') return current;
			if (v === 'unknown') throw new Error('Can’t check the Giving List: offline');
			forget(accountId);
		}
		none.delete(accountId);
		const found = await find(accountId);
		if (found && found !== current) {
			const v = await verify(accountId, found);
			if (v === 'ok') return found;
			if (v === 'unknown') throw new Error('Can’t check the Giving List: offline');
			forget(accountId);
		}
		return makeOnce(accountId);
	}

	return { locate, forWrite };
}

/**
 * What a one-shot read of a List says about who can see it.
 *
 * @typedef {object} ListRead
 * @property {string} description
 * @property {string | null} workspaceId
 * @property {Record<string, string | null>} accounts Every authorized
 *   account → its role.
 * @property {string | null} defaultRole What anyone else gets; `null`: not
 *   said, which counts as not private.
 * @property {number} pendingInvites Invitations not yet accepted.
 */

/**
 * @typedef {object} FindInput
 * @property {string} accountId
 * @property {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} storage
 * @property {() => Promise<{ id: string, type: string, name: string | null }[]>} catalog
 *   The caller's owned entities.
 * @property {(id: string) => Promise<ListRead | null>} readDescription
 *   `null` when gone or unreadable; throws when djibb can't be reached.
 * @property {(id: string) => boolean} hasLocalWork This device holds
 *   unflushed mutations for the List (its `initList`, say).
 */

/**
 * Whether a List is a Giving List only `accountId` can read (see the
 * header): theirs alone, as owner, nobody invited, unfiled, restricted to
 * everyone else, and marked with `giving` and no other kind.
 *
 * @param {ListRead | null} read
 * @param {string} accountId
 */
export function privateGivingList(read, accountId) {
	if (!read || read.workspaceId) return false;
	const members = Object.entries(read.accounts);
	if (members.length !== 1) return false;
	const [[who, role]] = members;
	if (who !== accountId || role !== 'owner') return false;
	if (read.pendingInvites !== 0) return false;
	// Fail closed: a default role it can't see might let anyone read it.
	if (read.defaultRole !== 'restricted') return false;
	const kinds = new Set(hushMarkerKinds(read.description));
	return kinds.size === 1 && kinds.has(GIVING_KIND);
}

/**
 * Check a Giving List just before writing to it: `ok`, `bad` (not private
 * to the caller, or gone), or `unknown` (djibb can't be reached; don't
 * write). One made on this device whose `initList` hasn't reached djibb
 * yet is `ok`: only this device has it.
 *
 * @param {Pick<FindInput, 'accountId' | 'readDescription' | 'hasLocalWork'>} input
 * @param {string} listId
 * @returns {Promise<'ok' | 'bad' | 'unknown'>}
 */
export async function verifyGivingList({ accountId, readDescription, hasLocalWork }, listId) {
	/** @type {ListRead | null} */
	let read;
	try {
		read = await readDescription(listId);
	} catch {
		return hasLocalWork(listId) ? 'ok' : 'unknown';
	}
	if (read === null) return hasLocalWork(listId) ? 'ok' : 'bad';
	return privateGivingList(read, accountId) ? 'ok' : 'bad';
}

/**
 * @param {FindInput} input
 * @returns {Promise<string | null>} The Giving List's id, or `null` when the
 *   person has none yet. Offline, a remembered one is returned unchecked,
 *   for reading this device's own copy; every write checks again.
 */
export async function findGivingList({
	accountId,
	storage,
	catalog,
	readDescription,
	hasLocalWork
}) {
	/** @param {ListRead | null} read */
	const usable = (read) => privateGivingList(read, accountId);
	const remembered = storage.getItem(storageKey(accountId));
	if (remembered) {
		/** @type {ListRead | null} */
		let read;
		try {
			read = await readDescription(remembered);
		} catch {
			// Offline: its Replicache store already holds a local copy.
			return remembered;
		}
		// Made on this device and not yet on djibb: it 404s until then.
		if (read === null && hasLocalWork(remembered)) return remembered;
		if (usable(read)) return remembered;
		forgetGivingList(storage, accountId);
	}

	const lists = (await catalog()).filter((e) => e.type === 'list');
	const ordered = [
		...lists.filter((e) => e.name === GIVING_NAME),
		...lists.filter((e) => e.name !== GIVING_NAME)
	];
	for (let i = 0; i < ordered.length; i += BATCH) {
		const batch = ordered.slice(i, i + BATCH);
		const reads = await Promise.all(batch.map((e) => readDescription(e.id)));
		const at = reads.findIndex(usable);
		if (at !== -1) {
			rememberGivingList(storage, accountId, batch[at].id);
			return batch[at].id;
		}
	}
	return null;
}

/**
 * @typedef {object} GivingEntry One live row of the Giving List.
 * @property {string} id
 * @property {string} name The item's name when it was saved.
 * @property {GivingRow} record
 */

/**
 * The Giving List's live rows, oldest first. Rows are found by their
 * parent, like Claims rows (GH #206), so sections made on djibb.com don't
 * hide them.
 *
 * @param {Record<string, any>} data The List's key → value store.
 * @param {string} listId
 * @returns {GivingEntry[]}
 */
function liveRows(data, listId) {
	const groups = new Set([listId]);
	for (const el of Object.values(data)) {
		if (el?.type === 'group' && !el.time_deleted) groups.add(el.id);
	}
	/** @type {(GivingEntry & { at: string })[]} */
	const rows = [];
	for (const el of Object.values(data)) {
		if (!el || el.type !== 'item' || el.time_deleted) continue;
		if (!groups.has(el.parent_element_ref)) continue;
		rows.push({
			id: el.id,
			name: typeof el.name === 'string' ? el.name : '',
			record: parseGivingRow(el.description),
			at: String(el.time_created ?? '')
		});
	}
	rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1));
	return rows.map(({ at: _at, ...r }) => r);
}

/**
 * The Maybes, oldest first, one per item (a second row for the same item,
 * made on another device, is ignored).
 *
 * @param {Record<string, any>} data The List's key → value store.
 * @param {string} listId
 * @returns {GivingEntry[]} With `wishlistId` and `itemId` always set.
 */
export function givingRows(data, listId) {
	const seen = new Set();
	return liveRows(data, listId).filter((r) => {
		if (givingRowKind(r.record) !== 'maybe') return false;
		const key = `${r.record.wishlistId} ${r.record.itemId}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/**
 * The stage set on each of the giver's claims, by claim row id (GH #226).
 *
 * @param {Record<string, any>} data
 * @param {string} listId
 * @returns {Map<string, Stage>}
 */
export function claimStages(data, listId) {
	/** @type {Map<string, Stage>} */
	const stages = new Map();
	for (const { record } of liveRows(data, listId)) {
		if (givingRowKind(record) !== 'claim' || !record.claimId || !record.stage) continue;
		if (!stages.has(record.claimId)) stages.set(record.claimId, record.stage);
	}
	return stages;
}

/**
 * Gifts that come from no Hush list, oldest first (GH #226).
 *
 * @param {Record<string, any>} data
 * @param {string} listId
 * @returns {GivingEntry[]} With `personId` always set.
 */
export const offListGifts = (data, listId) =>
	liveRows(data, listId).filter((r) => givingRowKind(r.record) === 'gift');

/**
 * The people the giver added or put in order, in the List's own order
 * (GH #226). One in no Exchange has no `wishlistId`; their gifts name this
 * row's id.
 *
 * @param {Record<string, any>} data
 * @param {string} listId
 * @returns {GivingEntry[]}
 */
export function trackerPeople(data, listId) {
	/** @type {string[]} */
	const refs = data[listId]?.child_element_refs ?? [];
	const at = new Map(refs.map((id, i) => [id, i]));
	/** @param {GivingEntry} r */
	const place = (r) => at.get(r.id) ?? refs.length;
	return liveRows(data, listId)
		.filter((r) => givingRowKind(r.record) === 'person')
		.sort((a, b) => place(a) - place(b));
}

/**
 * The claim a stage is for, and what to remember of its gift.
 *
 * @typedef {object} StagedClaim
 * @property {string} claimId
 * @property {string} name
 * @property {string} forName
 * @property {string} wishlistId
 * @property {string} itemId
 * @property {string | null} exchangeId
 * @property {string} price
 */

/**
 * The writes that set a claim's stage; `null` clears it (Undo of a first
 * one), so the date decides again.
 *
 * Its row's id **is** the claim row's id. Ids are per List in djibb, and
 * creating one that exists is a quiet no-op, so two devices staging the
 * same claim can't make two rows. That also means a row this device can't
 * see may exist: made on another device a moment ago, or archived on
 * djibb.com. So the write is always create, bring back, then set.
 *
 * @param {Record<string, any>} data
 * @param {string} listId
 * @param {StagedClaim} claim
 * @param {Stage | null} stage
 * @param {Date} now
 * @returns {{ create: ReturnType<typeof newGivingItem>, set: { id: string, fields: { description: string } } } | null}
 *   `null`: nothing to clear.
 */
export function stageWrites(data, listId, claim, stage, now) {
	const id = claim.claimId;
	const el = data[id];
	if (!el && !stage) return null;
	const { name, ...rest } = claim;
	const record = el ? parseGivingRow(el.description) : { ...emptyGivingRow(), ...rest };
	const next = {
		...record,
		claimId: id,
		stage,
		// A stage Hush can't read gives way to the one just set.
		extra: record.extra.filter((f) => f.key !== 'Stage')
	};
	return {
		create: newGivingItem({ id, listId, name, record: next, now }),
		set: { id, fields: { description: formatGivingRow(next) } }
	};
}

/**
 * A gift from no Hush list (GH #226), ready for `createListItem`. With no
 * stage it's one the giver isn't sure about: "Hat?".
 *
 * @param {{
 *   id: string,
 *   listId: string,
 *   name: string,
 *   personId: string,
 *   forName: string,
 *   exchangeId: string | null,
 *   stage: Stage | null,
 *   now: Date
 * }} input `personId`: their Wishlist, or their person row.
 */
export const newOffListGift = ({ id, listId, name, now, ...gift }) =>
	newGivingItem({ id, listId, name, now, record: { ...emptyGivingRow(), ...gift } });

/**
 * The write that sets an off-list gift's stage; `null` puts back its "?".
 *
 * @param {Record<string, any>} data
 * @param {string} id
 * @param {Stage | null} stage
 * @returns {{ id: string, fields: { description: string } } | null} `null`:
 *   it isn't in this List.
 */
export function offListStageWrite(data, id, stage) {
	const el = data[id];
	if (!el || el.time_deleted) return null;
	const record = parseGivingRow(el.description);
	return {
		id,
		fields: {
			description: formatGivingRow({
				...record,
				stage,
				// A stage Hush can't read gives way to the one just set.
				extra: record.extra.filter((f) => f.key !== 'Stage')
			})
		}
	};
}

/**
 * A person row (GH #226), ready for `createListItem`. For someone Hush
 * knows, its id comes from their Wishlist's, so two devices putting people
 * in order can't make two rows for one person.
 *
 * @param {{ id?: string, listId: string, name: string, wishlistId: string | null, now: Date }} input
 *   `id`: for someone Hush doesn't know.
 */
export const newPersonRow = ({ id, listId, name, wishlistId, now }) =>
	newGivingItem({
		id: wishlistId ? `i/${wishlistId.slice(2)}` : /** @type {string} */ (id),
		listId,
		name,
		now,
		record: { ...emptyGivingRow(), person: true, wishlistId }
	});

/**
 * The writes that put people in the giver's order (GH #226): a row for
 * whoever has none, then each row moved to its place at the front of the
 * List. People with a row who aren't in `people` (their list can't be read
 * right now, say) keep their places among the rest.
 *
 * @param {Record<string, any>} data
 * @param {string} listId
 * @param {Pick<import('./grid.js').TrackerColumn, 'key' | 'rowId' | 'wishlistId' | 'name'>[]} people
 * @param {Date} now
 * @returns {{ create: ReturnType<typeof newGivingItem>[], move: { id: string, toIndex: number }[] }}
 */
export function orderWrites(data, listId, people, now) {
	/** @type {ReturnType<typeof newGivingItem>[]} */
	const create = [];
	const wanted = people.map((p) => {
		if (p.rowId) return p.rowId;
		const row = newPersonRow({ id: p.key, listId, name: p.name, wishlistId: p.wishlistId, now });
		create.push(row);
		return row.id;
	});
	const theirs = new Set(wanted);
	const rows = trackerPeople(data, listId).map((r) => r.id);
	const next = [...wanted];
	const order = [
		...rows.map((id) => (theirs.has(id) ? /** @type {string} */ (next.shift()) : id)),
		...next
	];
	/** @type {string[]} */
	const refs = [...(data[listId]?.child_element_refs ?? [])];
	for (const { id } of create) if (!refs.includes(id)) refs.push(id);
	/** @type {{ id: string, toIndex: number }[]} */
	const move = [];
	order.forEach((id, toIndex) => {
		if (refs[toIndex] === id) return;
		const from = refs.indexOf(id);
		// In a section made on djibb.com: its place there isn't ours to set.
		if (from === -1) return;
		refs.splice(from, 1);
		refs.splice(toIndex, 0, id);
		move.push({ id, toIndex });
	});
	return { create, move };
}

/**
 * The row for one item, or `null`.
 *
 * @param {GivingEntry[]} rows
 * @param {string} wishlistId
 * @param {string} itemId
 */
export function maybeFor(rows, wishlistId, itemId) {
	return (
		rows.find((r) => r.record.wishlistId === wishlistId && r.record.itemId === itemId) ??
		null
	);
}

/**
 * A new row, ready for `createListItem` on the giver's own List.
 *
 * @param {{ id: string, listId: string, name: string, record: GivingRow, now: Date }} input
 */
export function newGivingItem({ id, listId, name, record, now }) {
	const at = now.toISOString();
	return {
		id,
		type: /** @type {const} */ ('item'),
		name: name.trim(),
		description: formatGivingRow(record),
		parent_element_ref: listId,
		references_entity_id: null,
		time_created: at,
		time_updated: at,
		time_deleted: null,
		value: { target_value: 1, value: 0, unit: '' },
		version: 0
	};
}
