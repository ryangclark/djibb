// @ts-check
/**
 * The planner: pure over a snapshot (ADR 0006). Same snapshot, same plan.
 * It reads nothing and writes nothing; `loadSnapshot` did the reading and
 * `execute` does the writing.
 *
 * - `plan`: what a reconcile repairs.
 * - `planBind`, `planReissue`, `planRelease`: the roster writes behind a
 *   join, a reissued link and a lost join race (S4). They return steps from
 *   the same closed union, so every write goes through the executor and
 *   confirms by reading back.
 *
 * S4 (open Exchange, join links) is the first slice with cases:
 *
 * - `createOwned` the roster, once the Exchange is open.
 * - `ensureRole` `viewer` (`atLeast`) on the Exchange List for every bound
 *   account whose slot is still on it, so a human's promotion (say, to
 *   co-organizer) is never undone.
 *
 * No inboxes yet: a ListGroup can't be added to an existing List (GH #97),
 * so the inbox is created by the slice that settles its sections.
 *
 * S5 (shared lists, issue #133) adds:
 *
 * - The display pointer: each participant item on the Exchange List points
 *   (`references_entity_id`) at the shared list its roster line records,
 *   or at nothing. Drift is repaired by compare-and-set.
 * - `ensureRole` `viewer` (`atLeast`) on every shared list the service is
 *   `admin` on, for every other participant (GH #84, #125). Never for the
 *   accounts who brought that list: they are its giftees.
 * - Revocation, where it is in reach: a slot removed from the Exchange List
 *   keeps its roster line, so its account loses `viewer` on the lists still
 *   shared, and its list stops being shared (`planUnshared`). A changed or
 *   cleared binding is revoked by the share call itself, which still knows
 *   the old list. Every revoke is `ensureAbsent` `onlyIf: 'viewer'`, so a
 *   role a human granted above that is never taken.
 * - `planShare`: the roster write behind linking a list.
 *
 * Later slices add their cases here:
 *
 * - Claims: `createOwned` Claims(W), `ensureRole` checker (`exact`) for
 *   givers, `ensureAbsent` for giftees and departed givers, count repair
 *   (`ensureItemQuantity`) and `Signed:` removal (`ensureItemFields`).
 * - Draw slices: inboxes, assignments as inbox items (`ensureItem`), pending
 *   pairings, `ensureNotice` for names-drawn.
 * - Closing: the service's own `admin` → `viewer`, unbinding, revoking.
 */

import { formatRosterSlot } from '$lib/records/rosterSlot.js';
import {
	canShare,
	isOpen,
	liveBindings,
	liveRows,
	liveSlots,
	sharedListOf
} from './view.js';

/** @typedef {import('./snapshot.js').Snapshot} Snapshot */
/** @typedef {import('./steps.js').Step} Step */
/** @typedef {import('./steps.js').EnsureAbsentStep} EnsureAbsentStep */
/** @typedef {import('./snapshot.js').RosterSlotRow} RosterSlotRow */
/** @typedef {import('$lib/records/rosterSlot.js').RosterSlot} RosterSlot */

/**
 * Why a roster write can't be planned:
 *
 * - `closed`: the Exchange isn't open (or isn't an Exchange the service can read).
 * - `gone`: the slot isn't on the Exchange List.
 * - `used`: another account holds the slot.
 * - `elsewhere`: the account already holds another slot (`slotId`).
 * - `joined`: the slot is bound, so it has no link to reissue.
 *
 * @typedef {{ ok: true, steps: Step[] } | { ok: false, reason: 'closed' | 'gone' | 'used' | 'joined' } | { ok: false, reason: 'elsewhere', slotId: string }} Planned
 */

/** A roster line's quantity: unused, but djibb's item schema needs one. */
const NO_QUANTITY = { value: 0, target_value: 0, unit: '' };

/**
 * @param {Snapshot} s
 * @returns {Step[]}
 */
function ensureRoster(s) {
	if (s.roster.entity) return [];
	return [
		{
			type: 'createOwned',
			entityId: s.roster.id,
			olderIds: s.roster.olderIds,
			init: {
				name: 'Hush roster',
				// Names its source (ADR 0006 §Every entity names its source).
				description: `Hush roster for: ${s.exchangeId}`
			}
		}
	];
}

/**
 * Write one slot's roster line: compare-and-set over the line as read, or a
 * new item at its derived id. `ensureItem` won't overwrite an item that
 * appeared since the snapshot, so the caller confirms by reading back.
 *
 * @param {Snapshot} s
 * @param {string} slotId
 * @param {(current: RosterSlot) => RosterSlot} change
 * @returns {Step[]}
 */
function writeLine(s, slotId, change) {
	const row = s.rosterSlots.find((r) => r.slotId === slotId);
	if (row) {
		const description = formatRosterSlot(change(row));
		if (description === row.description) return [];
		return [
			{
				type: 'ensureItemFields',
				entityId: s.roster.id,
				itemId: row.itemId,
				fields: { description },
				plannedFrom: { description: row.description }
			}
		];
	}
	return [
		...ensureRoster(s),
		{
			type: 'ensureItem',
			entityId: s.roster.id,
			item: {
				id: s.rosterSlotIds[slotId],
				parentId: s.roster.id,
				name: slotId,
				description: formatRosterSlot(
					change({ link: 1, accountId: null, wishlistId: null, lensId: null })
				),
				referencesEntityId: null,
				value: NO_QUANTITY
			}
		}
	];
}

/**
 * What a reconcile repairs. See the header for the cases.
 *
 * @param {Snapshot} snapshot
 * @param {Date} _now Passed in, never read from the clock, so "on the day"
 *   and closing are testable.
 * @returns {Step[]}
 */
export function plan(snapshot, _now) {
	if (!isOpen(snapshot)) return [];
	const live = liveSlots(snapshot);
	const accounts = [
		...new Set(
			snapshot.bindings.flatMap((b) =>
				b.accountId && live.has(b.slotId) ? [b.accountId] : []
			)
		)
	].sort();
	return [
		...ensureRoster(snapshot),
		...accounts.map(
			(accountId) =>
				/** @type {Step} */ ({
					type: 'ensureRole',
					entityId: snapshot.exchangeId,
					accountId,
					role: 'viewer',
					mode: 'atLeast'
				})
		),
		...pointers(snapshot),
		...sharing(snapshot)
	];
}

/** @param {string} a @param {string} b */
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Who is in, and which lists they brought, from the live roster lines.
 *
 * @param {Snapshot} s
 */
function participants(s) {
	const rows = liveRows(s);
	const givers = [
		...new Set(rows.flatMap((r) => (r.accountId ? [r.accountId] : [])))
	].sort(byId);
	/** Shared list → the accounts who brought it (its giftees). */
	/** @type {Map<string, Set<string>>} */
	const brought = new Map();
	for (const r of rows) {
		const list = sharedListOf(r);
		if (!list) continue;
		const by = brought.get(list) ?? new Set();
		if (r.accountId) by.add(r.accountId);
		brought.set(list, by);
	}
	return { givers, brought, lists: [...brought.keys()].sort(byId) };
}

/**
 * @param {string} entityId
 * @param {string} accountId
 * @returns {EnsureAbsentStep}
 */
const revokeViewer = (entityId, accountId) => ({
	type: 'ensureAbsent',
	entityId,
	accountId,
	onlyIf: 'viewer'
});

/**
 * The display pointer on each participant item: the shared list its roster
 * line records, or nothing. The roster is the truth; the Exchange List,
 * which its Organizer can edit, only shows it.
 *
 * @param {Snapshot} s
 * @returns {Step[]}
 */
function pointers(s) {
	/** @type {Step[]} */
	const steps = [];
	const items = [...(s.exchange?.items ?? [])].sort((a, b) => byId(a.id, b.id));
	for (const item of items) {
		const row = s.rosterSlots.find((r) => r.slotId === item.id);
		const want = row ? sharedListOf(row) : null;
		if (item.referencesEntityId === want) continue;
		steps.push({
			type: 'ensureItemFields',
			entityId: s.exchangeId,
			itemId: item.id,
			fields: { referencesEntityId: want },
			plannedFrom: { referencesEntityId: item.referencesEntityId }
		});
	}
	return steps;
}

/**
 * `viewer` on each shared list for every other participant, and the
 * revocations a removed slot leaves behind.
 *
 * @param {Snapshot} s
 * @returns {Step[]}
 */
function sharing(s) {
	const { givers, brought, lists } = participants(s);
	/** @type {Step[]} */
	const steps = [];
	for (const list of lists) {
		if (!canShare(s, list)) continue;
		const giftees = brought.get(list) ?? new Set();
		for (const giver of givers) {
			if (giftees.has(giver)) continue;
			steps.push({
				type: 'ensureRole',
				entityId: list,
				accountId: giver,
				role: 'viewer',
				mode: 'atLeast'
			});
		}
	}

	// Removed slots: their lines stay in the roster, so what they were
	// granted is still in reach.
	const live = liveSlots(s);
	const gone = s.rosterSlots.filter((r) => !live.has(r.slotId));
	/** @type {Map<string, EnsureAbsentStep>} */
	const revokes = new Map();
	const add = (/** @type {EnsureAbsentStep} */ step) =>
		revokes.set(`${step.entityId} ${step.accountId}`, step);
	for (const row of gone) {
		const account = row.accountId;
		if (account && !givers.includes(account)) {
			for (const list of lists) {
				if (!canShare(s, list) || brought.get(list)?.has(account)) continue;
				add(revokeViewer(list, account));
			}
		}
		for (const step of planUnshared(s, sharedListOf(row))) add(step);
	}
	return [
		...steps,
		...[...revokes.values()].sort(
			(a, b) => byId(a.entityId, b.entityId) || byId(a.accountId, b.accountId)
		)
	];
}

/**
 * Stop sharing `listId` with this Exchange: take `viewer` back from every
 * participant, once no live slot brings it any more. Only where the
 * service is `admin`, and never more than the `viewer` it grants.
 *
 * Another active Exchange may share the same list with some of the same
 * people; their next reconcile grants it again (the service keeps no index
 * of a list's Exchanges).
 *
 * @param {Snapshot} s Read after the binding changed.
 * @param {string | null} listId
 * @returns {EnsureAbsentStep[]}
 */
export function planUnshared(s, listId) {
	if (!listId || !isOpen(s) || !canShare(s, listId)) return [];
	const { givers, brought } = participants(s);
	if (brought.has(listId)) return [];
	return givers.map((giver) => revokeViewer(listId, giver));
}

/**
 * Record the list a participant brings (or `null`: none) on their roster
 * line. The caller has already proved they can edit it. A lens, when one is
 * brought, is a later slice; linking a Wishlist clears any lens.
 *
 * @param {Snapshot} s
 * @param {string} slotId The caller's own slot.
 * @param {string | null} wishlistId
 * @returns {Planned}
 */
export function planShare(s, slotId, wishlistId) {
	if (!isOpen(s)) return { ok: false, reason: 'closed' };
	if (!liveSlots(s).has(slotId)) return { ok: false, reason: 'gone' };
	return {
		ok: true,
		steps: writeLine(s, slotId, (line) => ({
			...line,
			wishlistId,
			lensId: null
		}))
	};
}

/**
 * Bind `accountId` to `slotId`: one account per slot, one slot per account
 * per Exchange (ADR 0002 GH #112, #117).
 *
 * @param {Snapshot} s
 * @param {string} slotId
 * @param {string} accountId
 * @returns {Planned}
 */
export function planBind(s, slotId, accountId) {
	if (!isOpen(s)) return { ok: false, reason: 'closed' };
	if (!liveSlots(s).has(slotId)) return { ok: false, reason: 'gone' };
	const holder = s.bindings.find((b) => b.slotId === slotId)?.accountId;
	if (holder === accountId) return { ok: true, steps: [] };
	if (holder) return { ok: false, reason: 'used' };
	// Only live slots count: a binding left on a removed slot doesn't lock
	// its account out.
	const other = liveBindings(s).find((b) => b.accountId === accountId);
	if (other) return { ok: false, reason: 'elsewhere', slotId: other.slotId };
	return {
		ok: true,
		steps: writeLine(s, slotId, (line) => ({ ...line, accountId }))
	};
}

/**
 * Give an unjoined slot a new link: bump its generation, which kills the
 * old one.
 *
 * @param {Snapshot} s
 * @param {string} slotId
 * @returns {Planned}
 */
export function planReissue(s, slotId) {
	if (!isOpen(s)) return { ok: false, reason: 'closed' };
	if (!liveSlots(s).has(slotId)) return { ok: false, reason: 'gone' };
	if (s.bindings.some((b) => b.slotId === slotId && b.accountId)) {
		return { ok: false, reason: 'joined' };
	}
	return {
		ok: true,
		steps: writeLine(s, slotId, (line) => ({ ...line, link: line.link + 1 }))
	};
}

/**
 * Undo `accountId`'s own binding to `slotId`, and nothing else: how a join
 * that lost a race for "one slot per account" backs out. The link stays the
 * same, so it still works for whoever it was meant for.
 *
 * @param {Snapshot} s
 * @param {string} slotId
 * @param {string} accountId
 * @returns {Step[]}
 */
export function planRelease(s, slotId, accountId) {
	const row = s.rosterSlots.find((r) => r.slotId === slotId);
	if (!row || row.accountId !== accountId) return [];
	return writeLine(s, slotId, (line) => ({ ...line, accountId: null }));
}
