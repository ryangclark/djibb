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
 * S6 (hidden claims, issue #134) adds Claims(W), for every Wishlist W a
 * live roster line brings (Hush ADR 0003 §The shape):
 *
 * - Only while W is shared here, by S5's live rule (`claimsShared`): claim
 *   rows copy W's content, so Claims(W) needs the owner's say as W does.
 * - `createOwned` Claims(W), with its Claims and Suggestions sections in
 *   the one `initList`, at derived ids, while the Exchange is open, shared
 *   or not; and `ensureGiftees`, its add-only `Giftee:` record of every
 *   account this roster has had bring W, before any grant (GH #204). Every
 *   planner keeps recorded giftees out, whichever Exchange recorded them.
 * - `ensureRole` `checker` (`exact`, `grant: 'claims'`) for every live
 *   giver who isn't one of W's giftees (the accounts bound to the lines
 *   that bring W), nor anyone a line of this roster ever brought W with
 *   (`Brought:`, GH #205).
 * - `ensureAbsent` (any role) for each of those left out who holds one,
 *   open or closed; and, once W stops being shared here (an editor's link,
 *   a demoted linker), for this Exchange's givers.
 * - Revocation, owed by the roster exactly as for shared lists, and in the
 *   same debts: a tombstoned W's Claims owes every account the roster has
 *   bound, and a removed slot owes its account's `checker` on every Claims
 *   this Exchange brings and its own W's Claims everyone. A debt is
 *   written off only when the Claims entity was read and shows it paid.
 *   Only this Exchange's roster is consulted, so a giver who also reaches
 *   W through another active Exchange gets `checker` back when that one
 *   reconciles (the same known limit as shared lists, GH #196).
 *
 * S7 (integrity, issue #135) adds, for every Claims(W) whose audit log
 * this run read, open or closed (`integrity.js`):
 *
 * - `ensureItemQuantity`: a row's count changed by anyone but its author
 *   (the first creator, per the log) goes back to the author's last value.
 * - `ensureItemFields`: every `Signed:` the service didn't write is
 *   removed, and a `Sign: now` row is signed with its author.
 *
 * Later slices add their cases here:
 *
 * - Claims: closing (S18).
 * - Draw slices: inboxes, assignments as inbox items (`ensureItem`), pending
 *   pairings, `ensureNotice` for names-drawn.
 * - Closing: the service's own `admin` → `viewer`, unbinding, revoking.
 */

import { everBrought, formatRosterSlot } from '$lib/records/rosterSlot.js';
import { integritySteps } from './integrity.js';
import {
	formatClaimsHeader,
	parseClaimsHeader
} from '$lib/records/claimsHeader.js';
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
	// is only a viewer there), but what is owed is still revoked, and the
	// service's own Claims are still repaired.
	if (!isOpen(snapshot))
		return [...sharing(snapshot, false), ...integrity(snapshot)];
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
					mode: 'atLeast',
					grant: 'exchange'
				})
		),
		...pointers(snapshot),
		...sharing(snapshot, true),
		...integrity(snapshot)
	];
}

/**
 * S7: repair every Claims(W) whose log this run read (`integrity.js`):
 * counts changed by anyone but their author restored, `Signed:` lines the
 * service didn't write removed, and named (`Sign: now`) claims signed.
 * Every Claims(W) read is the service's own, whichever Exchange brought it
 * into this snapshot, so each is repaired wherever it is read. Last in the
 * plan: nothing here depends on, or is needed by, a role step.
 *
 * @param {Snapshot} s
 * @returns {Step[]}
 */
function integrity(s) {
	return Object.keys(s.claims)
		.sort(byId)
		.flatMap((w) => integritySteps(s.claims[w], s.serviceAccountId));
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
	/** Master Wishlist → its giftees, the same way (Claims are per W). */
	/** @type {Map<string, Set<string>>} */
	const giftees = new Map();
	for (const r of rows) {
		for (const [map, list] of /** @type {const} */ ([
			[brought, sharedListOf(r)],
			[giftees, r.wishlistId]
		])) {
			if (!list) continue;
			const by = map.get(list) ?? new Set();
			if (r.accountId) by.add(r.accountId);
			map.set(list, by);
		}
	}
	// Accounts any line of this roster, live or removed, has ever brought W
	// with (now, as a tombstone, or in its lasting `Brought:` set): never
	// made a giver on Claims(W) while this Exchange lasts. So one of a
	// couple who stops sharing the list the other still brings, or who
	// relinks to another list, stays out of it (GH #205).
	/** @type {Map<string, Set<string>>} */
	const broughtBy = new Map();
	for (const r of s.rosterSlots) {
		if (!r.accountId) continue;
		for (const w of everBrought(r)) {
			if (!w) continue;
			const by = broughtBy.get(w) ?? new Set();
			by.add(r.accountId);
			broughtBy.set(w, by);
		}
	}
	/** Master Wishlist → the shared lists live lines bring it as. */
	/** @type {Map<string, Set<string>>} */
	const sharedAs = new Map();
	for (const r of rows) {
		const list = sharedListOf(r);
		if (!r.wishlistId || !list) continue;
		const as = sharedAs.get(r.wishlistId) ?? new Set();
		as.add(list);
		sharedAs.set(r.wishlistId, as);
	}
	/** Live account → the lists whose Claims it opted in to see (GH #204). */
	/** @type {Map<string, Set<string>>} */
	const seesClaims = new Map();
	for (const r of rows) {
		if (!r.accountId || !r.seesClaims?.length) continue;
		const sees = seesClaims.get(r.accountId) ?? new Set();
		for (const w of r.seesClaims) sees.add(w);
		seesClaims.set(r.accountId, sees);
	}
	return {
		givers,
		brought,
		lists: [...brought.keys()].sort(byId),
		giftees,
		broughtBy,
		sharedAs,
		seesClaims,
		wishlists: [...giftees.keys()].sort(byId)
	};
}

/**
 * The accounts holding `owner` or `admin` on W now, as the snapshot read
 * W's rules (never the service itself). Kept out of Claims(W) unless they
 * opt in (GH #204): a list's keeper is usually its giftee, or close to
 * them. In v1 the shared list is W itself, so its rules are W's.
 *
 * @param {Snapshot} s
 * @param {string} wishlistId
 * @returns {Set<string>}
 */
export function keepersOf(s, wishlistId) {
	const rules = s.sharedLists[wishlistId]?.rules;
	return new Set(
		Object.entries(rules?.authorized_accounts ?? {}).flatMap(([a, r]) =>
			a !== s.serviceAccountId && (r.role === 'owner' || r.role === 'admin')
				? [a]
				: []
		)
	);
}

/** @typedef {ReturnType<typeof participants>} Participants */

/**
 * Is W shared here, by S5's live rule? Some list a live line brings W as
 * may be shared (`mayShare`: the service is `admin` there and its linker is
 * `admin` or `owner` there now). Claims rows copy W's content (the item's
 * name, link and price, and the givers' notes), so Claims(W) is a partial
 * copy of W and needs the same owner's say.
 *
 * @param {Snapshot} s
 * @param {Participants} p
 * @param {string} wishlistId
 */
function claimsShared(s, p, wishlistId) {
	// A W filed under a Workspace fails closed: Workspace members hold
	// roles on it (djibb's resolver: explicit, then Workspace membership)
	// that the service can't read, so it can't tell who keeps W (GH #204;
	// a djibb signal for a personal Workspace is GH #210).
	if (s.sharedLists[wishlistId]?.workspaceId) return false;
	return [...(p.sharedAs.get(wishlistId) ?? [])].some((list) =>
		mayShare(s, p.brought, list)
	);
}

/**
 * Who should hold `checker` on Claims(W), as this Exchange's roster says:
 * every live giver but W's giftees (and anyone a line of this roster has
 * ever brought W with), while a live line brings W and W is shared here
 * (`claimsShared`); nobody otherwise. Sorted.
 *
 * @param {Snapshot} s
 * @param {Participants} p
 * @param {string} wishlistId
 * @returns {string[]}
 */
function claimers(s, p, wishlistId) {
	const giftees = p.giftees.get(wishlistId);
	if (!giftees || !claimsShared(s, p, wishlistId)) return [];
	// Not read: who W is for elsewhere is unknown, so nobody (fail closed).
	if (!s.claims[wishlistId]) return [];
	const ever = p.broughtBy.get(wishlistId) ?? new Set();
	const recorded = new Set(recordedGiftees(s, wishlistId));
	const keepers = keepersOf(s, wishlistId);
	return p.givers.filter(
		(g) =>
			!giftees.has(g) &&
			!ever.has(g) &&
			!recorded.has(g) &&
			(!keepers.has(g) || optedIn(p, g, wishlistId))
	);
}

/**
 * Every account any Exchange has had bring W, as Claims(W)'s own
 * `Giftee:` record says (GH #204). Claims(W) is the one entity all those
 * Exchanges share, so this is the cross-Exchange answer to "who is W for".
 * Empty when Claims(W) wasn't read or doesn't exist yet.
 *
 * @param {Snapshot} s
 * @param {string} wishlistId
 * @returns {string[]}
 */
export function recordedGiftees(s, wishlistId) {
	return parseClaimsHeader(s.claims[wishlistId]?.entity?.description).giftees;
}

/**
 * Every account this roster has had bring W, live line or removed, now or
 * ever: what this Exchange adds to Claims(W)'s `Giftee:` record. Sorted.
 *
 * @param {Participants} p
 * @param {string} wishlistId
 */
function broughtHere(p, wishlistId) {
	return [...(p.broughtBy.get(wishlistId) ?? [])].sort(byId);
}

/**
 * Has `account` asked, on its live line here, to see W's claims?
 *
 * @param {Participants} p
 * @param {string} account
 * @param {string} wishlistId
 */
function optedIn(p, account, wishlistId) {
	return p.seesClaims.get(account)?.has(wishlistId) ?? false;
}

/**
 * Accounts that must hold no role on Claims(W): its giftees, anyone this
 * roster has brought W with, and every owner or admin of W who is a giver
 * here and hasn't opted in here (GH #204). Sorted.
 *
 * A keeper who isn't in this Exchange is left to the Exchanges they are
 * in: each one grants them only with their opt-in there, and takes the
 * role back without it. (A keeper who opted in to W in one Exchange but
 * not in another they also give in is granted by the first and taken out
 * by the second: the cross-Exchange limit, GH #196.)
 *
 * @param {Snapshot} s
 * @param {Participants} p
 * @param {string} wishlistId
 */
function keptOut(s, p, wishlistId) {
	const ever = p.broughtBy.get(wishlistId) ?? new Set();
	return [
		...new Set([
			...(p.giftees.get(wishlistId) ?? []),
			...ever,
			// Recorded anywhere: out everywhere, whoever they are here.
			...recordedGiftees(s, wishlistId),
			...[...keepersOf(s, wishlistId)].filter(
				(k) => p.givers.includes(k) && !optedIn(p, k, wishlistId)
			)
		])
	].sort(byId);
}

/**
 * A grant's premise for Claims(W), as a fresh read says: the Exchange is
 * open, a live line still brings W and W is still shared here, and
 * `account` is a live giver who isn't (and wasn't, here) one of W's
 * giftees. The executor asks this just before it grants, and again just
 * after (`executePlan`): a giver who links W in between is W's giftee now,
 * and must not keep the role.
 *
 * @param {Snapshot} s Read just now, with `sharedLists` holding the rules
 *   of the list W is shared as (in v1, W itself).
 * @param {string} wishlistId
 * @param {string} account
 */
export function claimsGrantWanted(s, wishlistId, account) {
	if (!isOpen(s)) return false;
	return claimsAudience(s, wishlistId).includes(account);
}

/**
 * Who this Exchange wants on Claims(W) (`claimers`), for `visibleTo`, so
 * the ids handed out and the roles granted follow one rule.
 *
 * @param {Snapshot} s
 * @param {string} wishlistId
 */
export function claimsAudience(s, wishlistId) {
	return claimers(s, participants(s), wishlistId);
}

/**
 * `claimsAudience` for every Wishlist a live line brings, computing the
 * participants once.
 *
 * @param {Snapshot} s
 * @returns {Map<string, string[]>} Wishlist → who this Exchange wants on its Claims.
 */
export function claimsAudiences(s) {
	const p = participants(s);
	return new Map(p.wishlists.map((w) => [w, claimers(s, p, w)]));
}

/**
 * Why claims are off for W here, or `null` when they're on:
 *
 * - `workspace`: W is filed under a djibb.com Workspace, whose members hold
 *   roles the service can't see (fail closed, GH #204).
 * - `not-shared`: W isn't shared here (S5's rule: the service not `admin`,
 *   or its linker not `admin` or `owner`), or its rules weren't read.
 *
 * @param {Snapshot} s
 * @param {string} wishlistId
 * @returns {'workspace' | 'not-shared' | null}
 */
export function claimsOffFor(s, wishlistId) {
	if (s.sharedLists[wishlistId]?.workspaceId) return 'workspace';
	return claimsShared(s, participants(s), wishlistId) ? null : 'not-shared';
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
 * Grants on the shared lists and on Claims, and every revoke the roster
 * says is owed on either, with the roster writes that write a debt off
 * once a snapshot reads it paid. See the header.
 *
 * @param {Snapshot} s
 * @param {boolean} open Grants (and Claims creation) only while the
 *   Exchange is open.
 * @returns {Step[]}
 */
function sharing(s, open) {
	const p = participants(s);
	const { givers, brought, lists } = p;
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
					mode: 'atLeast',
					grant: 'shared-list'
				});
			}
		}
	}

	// Claims(W) for every W a live line brings: created while open, its
	// giftees out of it always, its givers in while open.
	/** @type {Step[]} */
	const claimCreates = [];
	/** @type {Step[]} */
	const claimRecords = [];
	/** @type {Step[]} */
	const claimGrants = [];
	/** @type {Map<string, EnsureAbsentStep>} */
	const claimRevokes = new Map();
	/** @param {import('./snapshot.js').ClaimsEntity} c @param {string} a */
	const roleIn = (c, a) =>
		c.entity?.rules.authorized_accounts[a]?.role ?? null;
	/** @param {import('./snapshot.js').ClaimsEntity} c @param {string} a */
	const takeOut = (c, a) => {
		const role = roleIn(c, a);
		// The owner is the service itself; never touched (never-do #3).
		if (role === null || role === 'owner') return false;
		claimRevokes.set(`${c.id} ${a}`, {
			type: 'ensureAbsent',
			entityId: c.id,
			accountId: a
		});
		return true;
	};
	// The `Giftee:` record on every Claims(W) this roster has ever brought,
	// open or closed, live line or not: add-only, before any grant below. A
	// Claims(W) about to be created gets it in its `initList` too, but an
	// entity already at that id (a racing create) keeps its own description,
	// so the record step follows the create.
	for (const w of Object.keys(s.claims).sort(byId)) {
		const c = s.claims[w];
		const here = broughtHere(p, w);
		if (here.length === 0) continue;
		if (!c.entity && !(open && p.giftees.has(w))) continue;
		const recorded = new Set(recordedGiftees(s, w));
		if (c.entity && here.every((a) => recorded.has(a))) continue;
		claimRecords.push({
			type: 'ensureGiftees',
			entityId: c.id,
			wishlistId: w,
			accounts: here
		});
	}

	for (const w of p.wishlists) {
		const c = s.claims[w];
		// Not read (a call that loads no Claims): plan nothing on it.
		if (!c) continue;
		const shared = claimsShared(s, p, w);
		if (!c.entity) {
			// Made as soon as a live line brings W, shared or not, so its
			// `Giftee:` record exists before any Exchange could grant on it
			// (GH #204). Nobody is granted until W is shared here.
			if (!open) continue;
			claimCreates.push({
				type: 'createOwned',
				entityId: c.id,
				olderIds: c.olderIds,
				init: {
					name: 'Hush claims',
					// Names its source (ADR 0006 §Every entity names its
					// source), and who it is for.
					description: formatClaimsHeader({
						wishlistId: w,
						giftees: broughtHere(p, w)
					}),
					sections: [
						{ id: c.sections.claims, name: 'Claims' },
						{ id: c.sections.suggestions, name: 'Suggestions' }
					]
				}
			});
		}
		for (const a of keptOut(s, p, w)) takeOut(c, a);
		const wanted = claimers(s, p, w);
		// W no longer shared here (an editor's link, a demoted linker, the
		// service no longer admin): this Exchange's givers give it back,
		// as S5 takes `viewer` on the list back. Read live every reconcile.
		// Only on a read that saw the list's rules: a list not read says
		// nothing about its sharing, so nothing is taken back on it.
		const readRules = [...(p.sharedAs.get(w) ?? [])].every(
			(l) => l in s.sharedLists
		);
		if (!shared && readRules) {
			for (const g of p.givers) if (!wanted.includes(g)) takeOut(c, g);
		}
		if (!open) continue;
		for (const giver of wanted) {
			if (roleIn(c, giver) === 'checker') continue;
			claimGrants.push({
				type: 'ensureRole',
				entityId: c.id,
				accountId: giver,
				role: 'checker',
				mode: 'exact',
				grant: 'claims',
				wishlistId: w
			});
		}
	}

	/**
	 * Plan the revokes owed on Claims(W) to `accounts`: any role there held
	 * by an account that this Exchange doesn't want on it (`claimers`).
	 * Answers whether any are still owed, or `null` when Claims(W) wasn't
	 * read (so nothing can be written off). The service alone grants on its
	 * own Claims, so every role there is the service's to take back.
	 *
	 * @param {string} w
	 * @param {string[]} accounts
	 * @returns {boolean | null}
	 */
	const oweClaims = (w, accounts) => {
		const c = s.claims[w];
		if (!c) return null;
		if (!c.entity) return false;
		const keep = new Set(claimers(s, p, w));
		let due = false;
		for (const a of accounts) {
			if (!keep.has(a) && takeOut(c, a)) due = true;
		}
		return due;
	};
	/**
	 * Both debts on a list a line no longer brings: `viewer` on it, and
	 * `checker` on its Claims (in v1 a shared list is its Wishlist). Both
	 * are planned, and either keeps the debt open.
	 *
	 * @param {string} list
	 * @param {string[]} accounts
	 */
	const oweBoth = (list, accounts) => {
		const shared = owe(list, accounts);
		const claimed = oweClaims(list, accounts);
		return shared !== false || claimed !== false;
	};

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
				return oweBoth(list, everyone);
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
				// And `checker` on every Claims this Exchange brings or owes.
				for (const w of [...p.wishlists, ...tombstoned]) {
					if (oweClaims(w, [account]) !== false) pending = true;
				}
			}
			for (const list of [sharedListOf(row), ...row.unshared]) {
				if (!list || brought.has(list)) continue;
				if (owe(list, everyone) !== false) pending = true;
			}
			// Its own W's Claims, unless a live line still brings W.
			for (const w of [row.wishlistId, ...row.unshared]) {
				if (!w || p.giftees.has(w)) continue;
				if (oweClaims(w, everyone) !== false) pending = true;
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

	/** @param {EnsureAbsentStep} a @param {EnsureAbsentStep} b */
	const byStep = (a, b) =>
		byId(a.entityId, b.entityId) || byId(a.accountId, b.accountId);
	return [
		...grants,
		...[...revokes.values()].sort(byStep),
		// Claims: create, then take out (giftees first of all), then grant.
		...claimCreates,
		// Who each Claims(W) is for, recorded before anyone is granted on it.
		...claimRecords,
		...[...claimRevokes.values()].sort(byStep),
		...claimGrants,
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
			// The list it leaves is remembered for good (`Brought:`, GH
			// #205): the tombstone is a debt and gets written off, but this
			// account stays out of that list's Claims.
			const brought = [...(line.brought ?? [])];
			if (old && old !== wishlistId) {
				if (!unshared.includes(old)) unshared.push(old);
				if (!brought.includes(old)) brought.push(old);
			}
			return { ...line, wishlistId, lensId: null, unshared, brought };
		})
	};
}

/**
 * Record (or clear) a keeper's opt-in to see W's claims on their own
 * roster line (`Sees claims:`, GH #204). The caller has already been
 * checked: not one of W's bringers, and (to turn it on) `owner` or `admin`
 * of W by their own token. Turning it off is allowed on a closed Exchange;
 * turning it on is not.
 *
 * @param {Snapshot} s
 * @param {string} slotId The caller's own slot.
 * @param {string} wishlistId
 * @param {boolean} on
 * @returns {Planned}
 */
export function planSeeClaims(s, slotId, wishlistId, on) {
	if (!isExchange(s) || (on && !isOpen(s))) return { ok: false, reason: 'closed' };
	if (!liveSlots(s).has(slotId)) return { ok: false, reason: 'gone' };
	return {
		ok: true,
		steps: writeLine(s, slotId, (line) => {
			const sees = (line.seesClaims ?? []).filter((w) => w !== wishlistId);
			return { ...line, seesClaims: on ? [...sees, wishlistId] : sees };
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
		// A new account never inherits the line's opt-ins (GH #204).
		steps: writeLine(s, slotId, (line) => ({ ...line, accountId, seesClaims: [] }))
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
	return writeLine(s, slotId, (line) => ({
		...line,
		accountId: null,
		seesClaims: []
	}));
}
