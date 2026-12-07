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
 * - `ensureRole` `viewer` (`atLeast`) on a shared list for every other
 *   participant (GH #84, #125), only while the service is `admin` there and
 *   the account that linked it is `admin` or `owner` there now
 *   (`linkerMayShare`). Never for the accounts who brought it (its
 *   giftees). Grants only while the Exchange is open.
 * - Revocation, driven by the roster so it survives races and crashes.
 *   Each owed revoke is planned again by every reconcile until one reads
 *   the list clean, and only then is the debt written off:
 *   - `Unshared:` tombstones a relink or "Stop sharing" leaves on the line:
 *     revoke on that list, then clear the tombstone.
 *   - A slot removed from the Exchange List keeps its line: its account
 *     loses `viewer` on the lists still shared, its lists stop being
 *     shared, then the line is marked `Revoked: yes` and never planned again.
 *   - A link whose linker was demoted below `admin` is revoked.
 *   Every revoke is `ensureAbsent` `onlyIf: 'viewer'`, planned only for a
 *   `viewer` the role log says the service granted (`grantedByService`),
 *   and only where the service is `admin`. Revokes run on a closed
 *   Exchange too; revoking everything at close is S18's.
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
	grantedByService,
	isExchange,
	isOpen,
	linkerMayShare,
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
					change({
						link: 1,
						accountId: null,
						wishlistId: null,
						lensId: null,
						unshared: [],
						revoked: false
					})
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
	if (!isExchange(snapshot)) return [];
	// Closed: no new grants and no writes to the Exchange List (the service
	// is only a viewer there), but what is owed is still revoked.
	if (!isOpen(snapshot)) return sharing(snapshot, false);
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
		...sharing(snapshot, true)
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
 * May this Exchange's link make `list` readable? The service must be
 * `admin` there, and some live line that brings it must be by an account
 * that is `admin` or `owner` there now.
 *
 * @param {Snapshot} s
 * @param {Map<string, Set<string>>} brought
 * @param {string} list
 */
function mayShare(s, brought, list) {
	return (
		canShare(s, list) &&
		[...(brought.get(list) ?? [])].some((a) => linkerMayShare(s, list, a))
	);
}

/**
 * A grant's premise, as a fresh read says: the Exchange is open, `list` is
 * still brought by a live line whose linker may share it, and `account` is
 * a live giver who didn't bring it. The executor asks this just before it
 * writes a `viewer` grant planned from an older snapshot (`premise`), so a
 * reconcile that read the roster before an unshare or a removal can't
 * grant after the revokes were written off.
 *
 * @param {Snapshot} s Read just now, with `sharedLists[list]` (rules only is enough).
 * @param {string} list
 * @param {string} account
 */
export function grantWanted(s, list, account) {
	if (!isOpen(s)) return false;
	const { givers, brought } = participants(s);
	if (!givers.includes(account) || brought.get(list)?.has(account)) return false;
	return mayShare(s, brought, list);
}

/**
 * Grants on the shared lists, and every revoke the roster says is owed,
 * with the roster writes that write a debt off once a snapshot reads it
 * paid. See the header.
 *
 * @param {Snapshot} s
 * @param {boolean} open Grants only while the Exchange is open.
 * @returns {Step[]}
 */
function sharing(s, open) {
	const { givers, brought, lists } = participants(s);
	const live = liveSlots(s);

	/** @param {string} list */
	const shareable = (list) => mayShare(s, brought, list);

	/** @type {Step[]} */
	const grants = [];
	if (open) {
		for (const list of lists) {
			if (!shareable(list)) continue;
			const giftees = brought.get(list) ?? new Set();
			for (const giver of givers) {
				if (giftees.has(giver)) continue;
				grants.push({
					type: 'ensureRole',
					entityId: list,
					accountId: giver,
					role: 'viewer',
					mode: 'atLeast'
				});
			}
		}
	}

	/** @type {Map<string, EnsureAbsentStep>} */
	const revokes = new Map();
	/**
	 * Plan the revokes owed on `list` to `accounts`: each `viewer` there the
	 * service granted. Answers whether any are still owed, or `null` when
	 * the list wasn't read (so nothing can be written off).
	 *
	 * @param {string} list
	 * @param {string[]} accounts
	 * @returns {boolean | null}
	 */
	const owe = (list, accounts) => {
		if (!(list in s.sharedLists)) return null;
		// Out of reach (unreadable, or the service isn't admin): nothing
		// the service can do, so nothing is owed.
		if (!canShare(s, list)) return false;
		const due = accounts.filter((a) => grantedByService(s, list, a));
		for (const a of due) {
			revokes.set(`${list} ${a}`, revokeViewer(list, a));
		}
		return due.length > 0;
	};

	// A link that may not share its list (an editor's, or a demoted
	// linker's) gets back what was granted through it.
	for (const list of lists) {
		if (shareable(list)) continue;
		const giftees = brought.get(list) ?? new Set();
		owe(list, givers.filter((g) => !giftees.has(g)));
	}

	// Everyone the roster has ever bound, live slot or removed: a tombstone
	// is owed to all of them, so a giver whose slot was removed in the same
	// window as the unshare is never missed (their line may be written off
	// first).
	const everyone = [
		...new Set(s.rosterSlots.flatMap((r) => (r.accountId ? [r.accountId] : [])))
	].sort(byId);
	const tombstoned = [
		...new Set(
			s.rosterSlots.flatMap((r) =>
				live.has(r.slotId) ? r.unshared.filter((l) => !brought.has(l)) : []
			)
		)
	].sort(byId);

	/** @type {Step[]} */
	const writes = [];
	for (const row of s.rosterSlots) {
		let { unshared, revoked } = row;
		if (live.has(row.slotId)) {
			// Tombstones: revoke, and write off once read clean.
			unshared = row.unshared.filter((list) => {
				// Brought again: the link's own rules govern it now.
				if (brought.has(list)) return false;
				return owe(list, everyone) !== false;
			});
			// A restored card starts afresh.
			revoked = false;
		} else if (!row.revoked) {
			// A removed slot: its account and its lists.
			let pending = false;
			const account = row.accountId;
			if (account && !givers.includes(account)) {
				// Every list this Exchange shares or still owes revokes on.
				for (const list of [...lists, ...tombstoned]) {
					if (owe(list, [account]) !== false) pending = true;
				}
			}
			for (const list of [sharedListOf(row), ...row.unshared]) {
				if (!list || brought.has(list)) continue;
				if (owe(list, everyone) !== false) pending = true;
			}
			revoked = !pending;
		}
		if (
			revoked !== row.revoked ||
			unshared.length !== row.unshared.length
		) {
			writes.push(
				...writeLine(s, row.slotId, (line) => ({ ...line, unshared, revoked }))
			);
		}
	}

	return [
		...grants,
		...[...revokes.values()].sort(
			(a, b) => byId(a.entityId, b.entityId) || byId(a.accountId, b.accountId)
		),
		...writes
	];
}

/**
 * Record the list a participant brings (or `null`: none) on their roster
 * line. The caller has already proved they can edit it. The list it
 * replaces is left as an `Unshared:` tombstone, so the revokes it is owed
 * are planned by every reconcile until one reads them done. A lens, when
 * one is brought, is a later slice; linking a Wishlist clears any lens.
 *
 * Stopping (`null`) is allowed on a closed Exchange; linking is not.
 *
 * @param {Snapshot} s
 * @param {string} slotId The caller's own slot.
 * @param {string | null} wishlistId
 * @returns {Planned}
 */
export function planShare(s, slotId, wishlistId) {
	if (!isExchange(s) || (wishlistId !== null && !isOpen(s))) {
		return { ok: false, reason: 'closed' };
	}
	if (!liveSlots(s).has(slotId)) return { ok: false, reason: 'gone' };
	const row = s.rosterSlots.find((r) => r.slotId === slotId);
	if (!row && wishlistId === null) return { ok: true, steps: [] };
	return {
		ok: true,
		steps: writeLine(s, slotId, (line) => {
			const old = sharedListOf(line);
			const unshared = line.unshared.filter((id) => id !== wishlistId);
			if (old && old !== wishlistId && !unshared.includes(old)) {
				unshared.push(old);
			}
			return { ...line, wishlistId, lensId: null, unshared };
		})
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
