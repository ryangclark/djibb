// @ts-check
/**
 * The S4 planner cases, pure over hand-built snapshots: no djibb.
 */
import { describe, expect, it } from 'vitest';
import { formatRosterSlot } from '$lib/records/rosterSlot.js';
import {
	plan,
	planBind,
	planRelease,
	planReissue,
	planShare,
	planUnshared
} from './plan.js';
import { exchangeView } from './view.js';

const EX = 'l/EX';
const ROSTER = 'l/ROSTER';
const SVC = 'a/hush';

/**
 * @param {object} [o]
 * @param {string} [o.serviceRole]
 * @param {boolean} [o.roster] Whether the roster exists.
 * @param {{ slotId: string, link?: number, accountId?: string | null, wishlistId?: string | null, lensId?: string | null }[]} [o.rows]
 * @param {string[]} [o.slots] Live slot item ids on the Exchange List.
 * @param {string} [o.description]
 * @param {Record<string, string>} [o.pointers] Slot id → the display
 *   pointer (`references_entity_id`) its Exchange List item carries now.
 * @param {Record<string, string | null>} [o.shared] Shared list id → the
 *   service's role on it, or `null` when it can't read it. Absent: not read.
 * @returns {import('./snapshot.js').Snapshot}
 */
function snap({
	serviceRole = 'admin',
	roster = true,
	rows = [],
	slots = ['i/a', 'i/b', 'i/c'],
	description = 'Mode: open\nHush: exchange',
	pointers = {},
	shared = {}
} = {}) {
	const rosterSlots = rows.map((r) => {
		const slot = {
			link: r.link ?? 1,
			accountId: r.accountId ?? null,
			wishlistId: r.wishlistId ?? null,
			lensId: r.lensId ?? null
		};
		return {
			slotId: r.slotId,
			itemId: `i/roster-${r.slotId}`,
			description: formatRosterSlot(slot),
			...slot
		};
	});
	return {
		exchangeId: EX,
		serviceAccountId: SVC,
		exchange: {
			id: EX,
			name: 'Test Birthday',
			description,
			rules: {
				authorized_accounts: {
					'a/org': { role: 'owner' },
					[SVC]: { role: /** @type {any} */ (serviceRole) }
				},
				default_role: 'restricted',
				set_by: 'user'
			},
			childIds: slots,
			groups: [],
			items: slots.map((id) => ({
				id,
				name: id.toUpperCase(),
				description: '',
				parentId: EX,
				referencesEntityId: pointers[id] ?? null,
				value: { value: 0, target_value: 1, unit: '' }
			}))
		},
		roster: {
			id: ROSTER,
			olderIds: ['l/ROSTER-OLD'],
			entity: roster
				? {
						id: ROSTER,
						name: 'Hush roster',
						description: '',
						rules: {
							authorized_accounts: { [SVC]: { role: 'owner' } },
							default_role: 'restricted',
							set_by: 'user'
						},
						childIds: [],
						groups: [],
						items: []
					}
				: null,
			audit: []
		},
		rosterSlots,
		rosterSlotIds: Object.fromEntries(
			[...slots, ...rows.map((r) => r.slotId)].map((s) => [s, `i/roster-${s}`])
		),
		bindings: rosterSlots
			.filter((r) => r.accountId)
			.map((r) => ({
				slotId: r.slotId,
				accountId: r.accountId,
				wishlistId: r.wishlistId,
				lensId: r.lensId
			})),
		sharedLists: Object.fromEntries(
			Object.entries(shared).map(([id, role]) => [
				id,
				role === null
					? null
					: {
							rules: {
								authorized_accounts: {
									'a/owner-of-it': { role: 'owner' },
									[SVC]: { role: /** @type {any} */ (role) }
								},
								default_role: 'restricted',
								set_by: 'user'
							}
						}
			])
		),
		claims: {},
		inboxes: {}
	};
}

/**
 * @param {string} entityId
 * @param {string} accountId
 * @returns {import('./steps.js').Step}
 */
const grant = (entityId, accountId) => ({
	type: 'ensureRole',
	entityId,
	accountId,
	role: 'viewer',
	mode: 'atLeast'
});

/**
 * @param {string} entityId
 * @param {string} accountId
 * @returns {import('./steps.js').Step}
 */
const revoke = (entityId, accountId) => ({
	type: 'ensureAbsent',
	entityId,
	accountId,
	onlyIf: 'viewer'
});

/**
 * @param {string} slotId
 * @param {string | null} to
 * @param {string | null} [from]
 * @returns {import('./steps.js').Step}
 */
const pointer = (slotId, to, from = null) => ({
	type: 'ensureItemFields',
	entityId: EX,
	itemId: slotId,
	fields: { referencesEntityId: to },
	plannedFrom: { referencesEntityId: from }
});

/**
 * The steps of one type (loosely typed, for assertions on their fields).
 *
 * @param {import('./steps.js').Step[]} steps
 * @param {string} type
 * @returns {any[]}
 */
const ofType = (steps, type) => steps.filter((s) => s.type === type);

const NOW = new Date('2026-12-06T12:00:00Z');

describe('plan (reconcile)', () => {
	it('creates the roster and grants every bound account viewer (atLeast) on the Exchange', () => {
		const s = snap({
			roster: false,
			rows: [
				{ slotId: 'i/b', accountId: 'a/b' },
				{ slotId: 'i/a', accountId: 'a/a' },
				{ slotId: 'i/c' }
			]
		});
		expect(plan(s, NOW)).toEqual([
			{
				type: 'createOwned',
				entityId: ROSTER,
				olderIds: ['l/ROSTER-OLD'],
				init: { name: 'Hush roster', description: `Hush roster for: ${EX}` }
			},
			{
				type: 'ensureRole',
				entityId: EX,
				accountId: 'a/a',
				role: 'viewer',
				mode: 'atLeast'
			},
			{
				type: 'ensureRole',
				entityId: EX,
				accountId: 'a/b',
				role: 'viewer',
				mode: 'atLeast'
			}
		]);
	});

	it('does nothing for a binding whose slot is gone from the Exchange List', () => {
		const s = snap({ rows: [{ slotId: 'i/gone', accountId: 'a/x' }] });
		expect(plan(s, NOW)).toEqual([]);
	});

	it('does nothing while the service is not admin, or for a List that is not an Exchange', () => {
		const rows = [{ slotId: 'i/a', accountId: 'a/a' }];
		expect(plan(snap({ serviceRole: 'viewer', rows }), NOW)).toEqual([]);
		expect(plan(snap({ rows, description: 'just a list' }), NOW)).toEqual([]);
		expect(plan({ ...snap({ rows }), exchange: null }, NOW)).toEqual([]);
	});

	it('does nothing for a List whose marker is only quoted in its notes', () => {
		const rows = [{ slotId: 'i/a', accountId: 'a/a' }];
		const description = 'Paste this:\nHush: exchange\ninto your List.';
		expect(plan(snap({ rows, description }), NOW)).toEqual([]);
	});
});

describe('plan (shared lists, S5)', () => {
	// Three participants, each bringing their own Wishlist, the service
	// admin on all three.
	const three = {
		rows: [
			{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
			{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
			{ slotId: 'i/c', accountId: 'a/c', wishlistId: 'l/WC' }
		],
		pointers: { 'i/a': 'l/WA', 'i/b': 'l/WB', 'i/c': 'l/WC' },
		shared: { 'l/WA': 'admin', 'l/WB': 'admin', 'l/WC': 'admin' }
	};

	it('grants every other participant viewer (atLeast) on each shared list, never its own bringer', () => {
		expect(ofType(plan(snap(three), NOW), 'ensureRole')).toEqual([
			grant(EX, 'a/a'),
			grant(EX, 'a/b'),
			grant(EX, 'a/c'),
			grant('l/WA', 'a/b'),
			grant('l/WA', 'a/c'),
			grant('l/WB', 'a/a'),
			grant('l/WB', 'a/c'),
			grant('l/WC', 'a/a'),
			grant('l/WC', 'a/b')
		]);
	});

	it('grants nothing on a list the service is not admin on (its owner has not let it), or cannot read', () => {
		const s = snap({
			...three,
			shared: { 'l/WA': 'viewer', 'l/WB': null }
		});
		const onLists = ofType(plan(s, NOW), 'ensureRole').filter(
			(st) => st.entityId !== EX
		);
		// l/WC was never read: no grants either.
		expect(onLists).toEqual([]);
	});

	it('shares a lens, not the master Wishlist, when the participant brought one', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA', lensId: 'l/LA' },
				{ slotId: 'i/b', accountId: 'a/b' }
			],
			pointers: { 'i/a': 'l/LA' },
			shared: { 'l/WA': 'admin', 'l/LA': 'admin' }
		});
		const onLists = ofType(plan(s, NOW), 'ensureRole').filter(
			(st) => st.entityId !== EX
		);
		expect(onLists).toEqual([grant('l/LA', 'a/b')]);
	});

	it('a couple bringing one list are both its giftees: neither is granted on it', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W' },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/W' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			pointers: { 'i/a': 'l/W', 'i/b': 'l/W' },
			shared: { 'l/W': 'admin' }
		});
		const onLists = ofType(plan(s, NOW), 'ensureRole').filter(
			(st) => st.entityId !== EX
		);
		expect(onLists).toEqual([grant('l/W', 'a/c')]);
	});

	it('writes the display pointer onto a participant item from the roster, and repairs drift', () => {
		const s = snap({
			...three,
			// a's pointer is missing, b's was repointed by hand, and c has a
			// pointer though its slot brought nothing.
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			pointers: { 'i/b': 'l/ELSEWHERE', 'i/c': 'l/WC' }
		});
		expect(ofType(plan(s, NOW), 'ensureItemFields')).toEqual([
			pointer('i/a', 'l/WA'),
			pointer('i/b', 'l/WB', 'l/ELSEWHERE'),
			pointer('i/c', null, 'l/WC')
		]);
		// In step: nothing to write.
		expect(ofType(plan(snap(three), NOW), 'ensureItemFields')).toEqual([]);
	});

	it('revokes on a removed slot: its account loses viewer on the lists still shared, and its list stops being shared', () => {
		const s = snap({
			...three,
			slots: ['i/a', 'i/b'],
			pointers: { 'i/a': 'l/WA', 'i/b': 'l/WB' }
		});
		const steps = plan(s, NOW);
		expect(ofType(steps, 'ensureAbsent')).toEqual([
			revoke('l/WA', 'a/c'),
			revoke('l/WB', 'a/c'),
			revoke('l/WC', 'a/a'),
			revoke('l/WC', 'a/b')
		]);
		// And no grants for or on the removed slot.
		expect(
			ofType(steps, 'ensureRole').filter(
				(st) => st.entityId === 'l/WC' || st.accountId === 'a/c'
			)
		).toEqual([]);
	});

	it('revokes nothing for a removed slot whose account or list is still in through a live one', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
				// a/b re-added under a new card; l/WA brought again too.
				{ slotId: 'i/gone', accountId: 'a/b', wishlistId: 'l/WA' }
			],
			slots: ['i/a', 'i/b'],
			pointers: { 'i/a': 'l/WA', 'i/b': 'l/WB' },
			shared: { 'l/WA': 'admin', 'l/WB': 'admin' }
		});
		expect(ofType(plan(s, NOW), 'ensureAbsent')).toEqual([]);
	});

	it('does nothing to shared lists while the Exchange is not open', () => {
		expect(plan(snap({ ...three, serviceRole: 'viewer' }), NOW)).toEqual([]);
	});
});

describe('planShare', () => {
	it('records the Wishlist on the caller’s roster line, by compare-and-set', () => {
		const s = snap({ rows: [{ slotId: 'i/a', accountId: 'a/a', link: 2 }] });
		expect(planShare(s, 'i/a', 'l/WA')).toEqual({
			ok: true,
			steps: [
				{
					type: 'ensureItemFields',
					entityId: ROSTER,
					itemId: 'i/roster-i/a',
					fields: {
						description: 'Link: 2\nAccount: a/a\nWishlist: l/WA'
					},
					plannedFrom: { description: 'Link: 2\nAccount: a/a' }
				}
			]
		});
	});

	it('replaces a lens and an earlier list, and clears them for "stop sharing"', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W1', lensId: 'l/L1' }
			]
		});
		expect(planShare(s, 'i/a', 'l/W2')).toMatchObject({
			ok: true,
			steps: [
				{ fields: { description: 'Link: 1\nAccount: a/a\nWishlist: l/W2' } }
			]
		});
		expect(planShare(s, 'i/a', null)).toMatchObject({
			ok: true,
			steps: [{ fields: { description: 'Link: 1\nAccount: a/a' } }]
		});
	});

	it('is a no-op when the line already says so', () => {
		const s = snap({
			rows: [{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' }]
		});
		expect(planShare(s, 'i/a', 'l/WA')).toEqual({ ok: true, steps: [] });
	});

	it('refuses a closed Exchange and a gone slot', () => {
		const rows = [{ slotId: 'i/a', accountId: 'a/a' }];
		expect(planShare(snap({ rows, serviceRole: 'viewer' }), 'i/a', 'l/W')).toEqual(
			{ ok: false, reason: 'closed' }
		);
		expect(planShare(snap({ rows }), 'i/zzz', 'l/W')).toEqual({
			ok: false,
			reason: 'gone'
		});
	});
});

describe('planUnshared', () => {
	const after = {
		rows: [
			{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W2' },
			{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
			{ slotId: 'i/c', accountId: 'a/c' }
		],
		shared: { 'l/W1': 'admin', 'l/W2': 'admin', 'l/WB': 'admin' }
	};

	it('takes viewer back from every participant on a list nobody brings any more', () => {
		expect(planUnshared(snap(after), 'l/W1')).toEqual([
			revoke('l/W1', 'a/a'),
			revoke('l/W1', 'a/b'),
			revoke('l/W1', 'a/c')
		]);
	});

	it('takes nothing back from a list still brought, one the service can’t share, or in a closed Exchange', () => {
		expect(planUnshared(snap(after), 'l/WB')).toEqual([]);
		expect(planUnshared(snap({ ...after, shared: {} }), 'l/W1')).toEqual([]);
		expect(
			planUnshared(snap({ ...after, serviceRole: 'viewer' }), 'l/W1')
		).toEqual([]);
		expect(planUnshared(snap(after), null)).toEqual([]);
	});
});

describe('planBind', () => {
	it('writes a new roster line at the derived id, creating the roster first if needed', () => {
		expect(planBind(snap({ roster: false }), 'i/a', 'a/a')).toEqual({
			ok: true,
			steps: [
				{
					type: 'createOwned',
					entityId: ROSTER,
					olderIds: ['l/ROSTER-OLD'],
					init: { name: 'Hush roster', description: `Hush roster for: ${EX}` }
				},
				{
					type: 'ensureItem',
					entityId: ROSTER,
					item: {
						id: 'i/roster-i/a',
						parentId: ROSTER,
						name: 'i/a',
						description: 'Link: 1\nAccount: a/a',
						referencesEntityId: null,
						value: { value: 0, target_value: 0, unit: '' }
					}
				}
			]
		});
	});

	it('binds an existing line by compare-and-set, keeping its link number', () => {
		const s = snap({ rows: [{ slotId: 'i/a', link: 3 }] });
		expect(planBind(s, 'i/a', 'a/a')).toEqual({
			ok: true,
			steps: [
				{
					type: 'ensureItemFields',
					entityId: ROSTER,
					itemId: 'i/roster-i/a',
					fields: { description: 'Link: 3\nAccount: a/a' },
					plannedFrom: { description: 'Link: 3' }
				}
			]
		});
	});

	it('is a no-op for the account already bound there', () => {
		const s = snap({ rows: [{ slotId: 'i/a', accountId: 'a/a' }] });
		expect(planBind(s, 'i/a', 'a/a')).toEqual({ ok: true, steps: [] });
	});

	it('refuses a slot someone else holds, a second slot, a gone slot and a closed Exchange', () => {
		const s = snap({ rows: [{ slotId: 'i/a', accountId: 'a/a' }] });
		expect(planBind(s, 'i/a', 'a/b')).toEqual({ ok: false, reason: 'used' });
		expect(planBind(s, 'i/b', 'a/a')).toEqual({
			ok: false,
			reason: 'elsewhere',
			slotId: 'i/a'
		});
		expect(planBind(s, 'i/zzz', 'a/b')).toEqual({ ok: false, reason: 'gone' });
		expect(planBind(snap({ serviceRole: 'editor' }), 'i/a', 'a/b')).toEqual({
			ok: false,
			reason: 'closed'
		});
	});

	it('ignores a binding left on a removed slot: that account can join again', () => {
		const s = snap({ rows: [{ slotId: 'i/removed', accountId: 'a/a' }] });
		expect(planBind(s, 'i/a', 'a/a')).toMatchObject({ ok: true });
	});
});

describe('planReissue', () => {
	it('bumps the link number, from 1 when the slot has no line yet', () => {
		expect(planReissue(snap(), 'i/a')).toMatchObject({
			ok: true,
			steps: [
				{
					type: 'ensureItem',
					item: { id: 'i/roster-i/a', description: 'Link: 2' }
				}
			]
		});
		expect(
			planReissue(snap({ rows: [{ slotId: 'i/a', link: 2 }] }), 'i/a')
		).toEqual({
			ok: true,
			steps: [
				{
					type: 'ensureItemFields',
					entityId: ROSTER,
					itemId: 'i/roster-i/a',
					fields: { description: 'Link: 3' },
					plannedFrom: { description: 'Link: 2' }
				}
			]
		});
	});

	it('refuses a joined slot', () => {
		const s = snap({ rows: [{ slotId: 'i/a', accountId: 'a/a' }] });
		expect(planReissue(s, 'i/a')).toEqual({ ok: false, reason: 'joined' });
	});
});

describe('planRelease', () => {
	it("unbinds the account's own line, and nothing else", () => {
		const s = snap({ rows: [{ slotId: 'i/a', accountId: 'a/a', link: 2 }] });
		expect(planRelease(s, 'i/a', 'a/a')).toEqual([
			{
				type: 'ensureItemFields',
				entityId: ROSTER,
				itemId: 'i/roster-i/a',
				fields: { description: 'Link: 2' },
				plannedFrom: { description: 'Link: 2\nAccount: a/a' }
			}
		]);
		expect(planRelease(s, 'i/a', 'a/b')).toEqual([]);
	});
});

describe('exchangeView', () => {
	const s = snap({
		rows: [
			{ slotId: 'i/a', accountId: 'a/a' },
			{ slotId: 'i/b', link: 2 }
		]
	});

	it('tells the Organizer which slots have joined, and nobody else', () => {
		expect(exchangeView(s, 'a/org')).toEqual({
			exchangeId: EX,
			open: true,
			organizer: true,
			mySlotId: null,
			myList: null,
			slots: [
				{ slotId: 'i/a', joined: true },
				{ slotId: 'i/b', joined: false },
				{ slotId: 'i/c', joined: false }
			]
		});
		expect(exchangeView(s, 'a/a')).toEqual({
			exchangeId: EX,
			open: true,
			organizer: false,
			mySlotId: 'i/a',
			myList: null,
			slots: null
		});
	});

	it("tells a participant their own shared list, and whether the others can see it yet", () => {
		const shared = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' }
			],
			shared: { 'l/WA': 'admin', 'l/WB': 'viewer' }
		});
		expect(exchangeView(shared, 'a/a').myList).toEqual({
			id: 'l/WA',
			visible: true
		});
		expect(exchangeView(shared, 'a/b').myList).toEqual({
			id: 'l/WB',
			visible: false
		});
	});

	it('never counts the service as an Organizer', () => {
		expect(exchangeView(s, SVC).organizer).toBe(false);
	});

	it('gives no slot for a binding on a removed slot', () => {
		const gone = snap({ rows: [{ slotId: 'i/removed', accountId: 'a/a' }] });
		expect(exchangeView(gone, 'a/a').mySlotId).toBeNull();
	});
});
