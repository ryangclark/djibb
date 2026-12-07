// @ts-check
/**
 * The S4 planner cases, pure over hand-built snapshots: no djibb.
 */
import { describe, expect, it } from 'vitest';
import { formatRosterSlot } from '$lib/records/rosterSlot.js';
import {
	grantWanted,
	plan,
	planBind,
	planRelease,
	planReissue,
	planShare
} from './plan.js';
import { exchangeView } from './view.js';

const EX = 'l/EX';
const ROSTER = 'l/ROSTER';
const SVC = 'a/hush';

/**
 * @typedef {object} SharedSpec
 * @property {string} [service] The service's role.
 * @property {Record<string, string | null>} [members] Roles to set (`null` removes).
 * @property {string[]} [granted] Accounts the service made `viewer` (in the role log).
 * @property {import('./snapshot.js').RoleEvent[]} [log] Role-log entries after those.
 */

/**
 * @param {object} [o]
 * @param {string} [o.serviceRole]
 * @param {boolean} [o.roster] Whether the roster exists.
 * @param {{ slotId: string, link?: number, accountId?: string | null, wishlistId?: string | null, lensId?: string | null, unshared?: string[], revoked?: boolean }[]} [o.rows]
 * @param {string[]} [o.slots] Live slot item ids on the Exchange List.
 * @param {string} [o.description]
 * @param {Record<string, string>} [o.pointers] Slot id → the display
 *   pointer (`references_entity_id`) its Exchange List item carries now.
 * @param {Record<string, string | null | SharedSpec>} [o.shared] Shared
 *   list id → the service's role on it (or a fuller spec), or `null` when it
 *   can't read it. Absent: not read. Every account a roster row brings the
 *   list with is its `owner`, unless `members` says otherwise.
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
			lensId: r.lensId ?? null,
			unshared: r.unshared ?? [],
			revoked: r.revoked ?? false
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
			Object.entries(shared).map(([id, spec]) => {
				if (spec === null) return [id, null];
				const o = typeof spec === 'string' ? { service: spec } : spec;
				// Whoever brings a list owns it, unless `members` says otherwise.
				/** @type {Record<string, { role: any }>} */
				const accounts = {};
				for (const r of rows) {
					const list = r.lensId ?? r.wishlistId;
					if (list === id && r.accountId) accounts[r.accountId] = { role: 'owner' };
				}
				if (o.service) accounts[SVC] = { role: o.service };
				for (const a of o.granted ?? []) accounts[a] = { role: 'viewer' };
				for (const [a, role] of Object.entries(o.members ?? {})) {
					if (role === null) delete accounts[a];
					else accounts[a] = { role };
				}
				return [
					id,
					{
						rules: {
							authorized_accounts: accounts,
							default_role: 'restricted',
							set_by: 'user'
						},
						roleLog: [
							...(o.granted ?? []).map((a) => ({
								author: SVC,
								name: 'changeMemberRole',
								target: a,
								role: 'viewer'
							})),
							...(o.log ?? [])
						]
					}
				];
			})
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

/**
 * The writes to roster lines.
 *
 * @param {import('./steps.js').Step[]} steps
 * @returns {any[]}
 */
const rosterWrites = (steps) =>
	steps.filter((s) => s.type === 'ensureItemFields' && s.entityId === ROSTER);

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

	it('grants nothing for a binding whose slot is gone, and marks it Revoked once (nothing was in reach)', () => {
		const s = snap({ rows: [{ slotId: 'i/gone', accountId: 'a/x' }] });
		expect(plan(s, NOW)).toEqual([
			{
				type: 'ensureItemFields',
				entityId: ROSTER,
				itemId: 'i/roster-i/gone',
				fields: { description: 'Link: 1\nAccount: a/x\nRevoked: yes' },
				plannedFrom: { description: 'Link: 1\nAccount: a/x' }
			}
		]);
		const marked = snap({
			rows: [{ slotId: 'i/gone', accountId: 'a/x', revoked: true }]
		});
		expect(plan(marked, NOW)).toEqual([]);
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

	// The same three after the service granted everyone, as djibb's role
	// log records it.
	const granted = {
		...three,
		shared: {
			'l/WA': { service: 'admin', granted: ['a/b', 'a/c'] },
			'l/WB': { service: 'admin', granted: ['a/a', 'a/c'] },
			'l/WC': { service: 'admin', granted: ['a/a', 'a/b'] }
		}
	};
	const cGone = {
		...granted,
		slots: ['i/a', 'i/b'],
		pointers: { 'i/a': 'l/WA', 'i/b': 'l/WB' }
	};

	it('revokes on a removed slot: its account loses viewer on the lists still shared, and its list stops being shared', () => {
		const steps = plan(snap(cGone), NOW);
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
		// Not marked done yet: a later reconcile has to read it clean first.
		expect(rosterWrites(steps)).toEqual([]);
	});

	it('marks a removed slot Revoked once a reconcile reads it clean, then plans nothing for it again', () => {
		const clean = snap({
			...cGone,
			shared: {
				'l/WA': { service: 'admin', granted: ['a/b'] },
				'l/WB': { service: 'admin', granted: ['a/a'] },
				'l/WC': 'admin'
			}
		});
		const steps = plan(clean, NOW);
		expect(ofType(steps, 'ensureAbsent')).toEqual([]);
		expect(rosterWrites(steps)).toEqual([
			{
				type: 'ensureItemFields',
				entityId: ROSTER,
				itemId: 'i/roster-i/c',
				fields: {
					description: 'Link: 1\nAccount: a/c\nWishlist: l/WC\nRevoked: yes'
				},
				plannedFrom: { description: 'Link: 1\nAccount: a/c\nWishlist: l/WC' }
			}
		]);
		// Marked: even a stray grant is no longer this line's business.
		const marked = snap({
			...cGone,
			rows: cGone.rows.map((r) =>
				r.slotId === 'i/c' ? { ...r, revoked: true } : r
			)
		});
		expect(ofType(plan(marked, NOW), 'ensureAbsent')).toEqual([]);
		expect(rosterWrites(plan(marked, NOW))).toEqual([]);
	});

	it('never revokes a viewer a human granted, even one the service granted first', () => {
		const s = snap({
			...cGone,
			shared: {
				...granted.shared,
				// Ryan re-granted c himself after the service did.
				'l/WA': {
					service: 'admin',
					granted: ['a/b', 'a/c'],
					log: [
						{ author: 'a/a', name: 'changeMemberRole', target: 'a/c', role: 'viewer' }
					]
				},
				// A whole-set rewrite by a human touches everyone.
				'l/WB': {
					service: 'admin',
					granted: ['a/a', 'a/c'],
					log: [{ author: 'a/b', name: 'setListAuthRules', target: null, role: null }]
				}
			}
		});
		expect(ofType(plan(s, NOW), 'ensureAbsent')).toEqual([
			revoke('l/WC', 'a/a'),
			revoke('l/WC', 'a/b')
		]);
	});

	it('grants only for a link by an admin or owner of the list: an editor’s link is recorded, not shared', () => {
		const s = snap({
			...three,
			shared: {
				// a/a is only an editor on l/WA; its owner is someone else.
				'l/WA': { service: 'admin', members: { 'a/a': 'editor', 'a/v': 'owner' } },
				'l/WB': { service: 'admin', members: { 'a/b': 'admin', 'a/v': 'owner' } },
				'l/WC': 'admin'
			}
		});
		expect(
			ofType(plan(s, NOW), 'ensureRole').filter((st) => st.entityId !== EX)
		).toEqual([
			grant('l/WB', 'a/a'),
			grant('l/WB', 'a/c'),
			grant('l/WC', 'a/a'),
			grant('l/WC', 'a/b')
		]);
	});

	it('revokes what it granted once the linker is demoted', () => {
		const s = snap({
			...granted,
			shared: {
				...granted.shared,
				'l/WA': {
					service: 'admin',
					granted: ['a/b', 'a/c'],
					members: { 'a/a': 'editor', 'a/v': 'owner' }
				}
			}
		});
		const steps = plan(s, NOW);
		expect(ofType(steps, 'ensureAbsent')).toEqual([
			revoke('l/WA', 'a/b'),
			revoke('l/WA', 'a/c')
		]);
		expect(steps.some((st) => st.type === 'ensureRole' && st.entityId === 'l/WA')).toBe(false);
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

	it('grants nothing while the Exchange is not open, and leaves standing grants for closing (S18)', () => {
		expect(plan(snap({ ...granted, serviceRole: 'viewer' }), NOW)).toEqual([]);
	});

	it('still revokes what it owes while the Exchange is not open', () => {
		const s = snap({
			...granted,
			serviceRole: 'viewer',
			slots: ['i/a', 'i/b'],
			pointers: { 'i/a': 'l/WA', 'i/b': 'l/WB' }
		});
		expect(ofType(plan(s, NOW), 'ensureAbsent')).toEqual([
			revoke('l/WA', 'a/c'),
			revoke('l/WB', 'a/c'),
			revoke('l/WC', 'a/a'),
			revoke('l/WC', 'a/b')
		]);
	});
});

describe('grantWanted (a grant’s premise, re-checked before it is written)', () => {
	const rows = [
		{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
		{ slotId: 'i/b', accountId: 'a/b' },
		{ slotId: 'i/c', accountId: 'a/c' }
	];

	it('holds for a live giver on a list a live, qualified linker brings', () => {
		const s = snap({ rows, shared: { 'l/WA': 'admin' } });
		expect(grantWanted(s, 'l/WA', 'a/b')).toBe(true);
		// Never for its bringer, a removed giver, or a stranger.
		expect(grantWanted(s, 'l/WA', 'a/a')).toBe(false);
		expect(grantWanted(snap({ rows, slots: ['i/a', 'i/c'], shared: { 'l/WA': 'admin' } }), 'l/WA', 'a/b')).toBe(false);
		expect(grantWanted(s, 'l/WA', 'a/zed')).toBe(false);
	});

	it('fails once the list is unshared, the linker can’t share it, the service isn’t admin, or the Exchange closed', () => {
		const unshared = snap({
			rows: [{ ...rows[0], wishlistId: null, unshared: ['l/WA'] }, ...rows.slice(1)],
			shared: { 'l/WA': { service: 'admin', members: { 'a/a': 'owner' } } }
		});
		expect(grantWanted(unshared, 'l/WA', 'a/b')).toBe(false);
		expect(
			grantWanted(snap({ rows, shared: { 'l/WA': { service: 'admin', members: { 'a/a': 'editor' } } } }), 'l/WA', 'a/b')
		).toBe(false);
		expect(grantWanted(snap({ rows, shared: { 'l/WA': 'viewer' } }), 'l/WA', 'a/b')).toBe(false);
		expect(grantWanted(snap({ rows, shared: {} }), 'l/WA', 'a/b')).toBe(false);
		expect(
			grantWanted(snap({ rows, serviceRole: 'viewer', shared: { 'l/WA': 'admin' } }), 'l/WA', 'a/b')
		).toBe(false);
	});
});

describe('plan (Unshared: tombstones)', () => {
	// a used to bring l/W1, which the service shared with b and c.
	const rows = [
		{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA', unshared: ['l/W1'] },
		{ slotId: 'i/b', accountId: 'a/b' },
		{ slotId: 'i/c', accountId: 'a/c' }
	];
	const pointers = { 'i/a': 'l/WA' };
	const owing = {
		rows,
		pointers,
		shared: {
			'l/WA': { service: 'admin', granted: ['a/b', 'a/c'] },
			'l/W1': {
				service: 'admin',
				members: { 'a/a': 'owner' },
				granted: ['a/b', 'a/c']
			}
		}
	};

	it('revokes the viewers it granted on a list nobody brings any more, and keeps the tombstone', () => {
		const steps = plan(snap(owing), NOW);
		expect(ofType(steps, 'ensureAbsent')).toEqual([
			revoke('l/W1', 'a/b'),
			revoke('l/W1', 'a/c')
		]);
		expect(rosterWrites(steps)).toEqual([]);
	});

	it('clears the tombstone once a reconcile reads the list clean', () => {
		const clean = snap({
			...owing,
			shared: { ...owing.shared, 'l/W1': { service: 'admin', members: { 'a/a': 'owner' } } }
		});
		const steps = plan(clean, NOW);
		expect(ofType(steps, 'ensureAbsent')).toEqual([]);
		expect(rosterWrites(steps)).toEqual([
			{
				type: 'ensureItemFields',
				entityId: ROSTER,
				itemId: 'i/roster-i/a',
				fields: { description: 'Link: 1\nAccount: a/a\nWishlist: l/WA' },
				plannedFrom: {
					description: 'Link: 1\nAccount: a/a\nWishlist: l/WA\nUnshared: l/W1'
				}
			}
		]);
	});

	it('clears it with nothing to revoke when the list is out of reach, or brought again', () => {
		for (const w1 of [null, 'viewer']) {
			const s = snap({ ...owing, shared: { ...owing.shared, 'l/W1': w1 } });
			expect(ofType(plan(s, NOW), 'ensureAbsent')).toEqual([]);
			expect(rosterWrites(plan(s, NOW))).toHaveLength(1);
		}
		// c brings l/W1 now, as its owner: the old link's grants are the new
		// link's, nothing is owed.
		const again = snap({
			...owing,
			rows: [...rows.slice(0, 2), { slotId: 'i/c', accountId: 'a/c', wishlistId: 'l/W1' }],
			shared: {
				...owing.shared,
				'l/W1': {
					service: 'admin',
					granted: ['a/b', 'a/a'],
					members: { 'a/c': 'owner' }
				}
			}
		});
		expect(
			ofType(plan(again, NOW), 'ensureAbsent').filter((st) => st.entityId === 'l/W1')
		).toEqual([]);
		expect(rosterWrites(plan(again, NOW))).toHaveLength(1);
	});

	it('owes a tombstoned list to a giver whose slot was removed in the same window', () => {
		// a shared l/W1 and b got viewer; the Organizer removed b; a stopped
		// sharing; no reconcile ran in between.
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', unshared: ['l/W1'] },
				{ slotId: 'i/b', accountId: 'a/b' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			slots: ['i/a', 'i/c'],
			shared: {
				'l/W1': {
					service: 'admin',
					members: { 'a/a': 'owner' },
					granted: ['a/b', 'a/c']
				}
			}
		});
		const steps = plan(s, NOW);
		expect(ofType(steps, 'ensureAbsent')).toEqual([
			revoke('l/W1', 'a/b'),
			revoke('l/W1', 'a/c')
		]);
		// Nothing written off while b still holds it.
		expect(rosterWrites(steps)).toEqual([]);

		// Once only b's viewer is left, neither the tombstone nor b's line
		// is written off.
		const bLeft = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', unshared: ['l/W1'] },
				{ slotId: 'i/b', accountId: 'a/b' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			slots: ['i/a', 'i/c'],
			shared: {
				'l/W1': { service: 'admin', members: { 'a/a': 'owner' }, granted: ['a/b'] }
			}
		});
		expect(ofType(plan(bLeft, NOW), 'ensureAbsent')).toEqual([
			revoke('l/W1', 'a/b')
		]);
		expect(rosterWrites(plan(bLeft, NOW))).toEqual([]);
	});

	it('keeps the tombstone when the list was not read at all', () => {
		const unread = snap({ ...owing, shared: { 'l/WA': owing.shared['l/WA'] } });
		expect(rosterWrites(plan(unread, NOW))).toEqual([]);
	});

	it('revokes on a closed Exchange too', () => {
		expect(ofType(plan(snap({ ...owing, serviceRole: 'viewer' }), NOW), 'ensureAbsent')).toEqual([
			revoke('l/W1', 'a/b'),
			revoke('l/W1', 'a/c')
		]);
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

	it('replaces a lens and an earlier list, and clears them for "stop sharing", leaving a tombstone for the old list', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W1', lensId: 'l/L1' }
			]
		});
		expect(planShare(s, 'i/a', 'l/W2')).toMatchObject({
			ok: true,
			steps: [
				{
					fields: {
						description: 'Link: 1\nAccount: a/a\nWishlist: l/W2\nUnshared: l/L1'
					}
				}
			]
		});
		expect(planShare(s, 'i/a', null)).toMatchObject({
			ok: true,
			steps: [{ fields: { description: 'Link: 1\nAccount: a/a\nUnshared: l/L1' } }]
		});
	});

	it('keeps earlier tombstones, and drops one for a list brought back', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W2', unshared: ['l/W1'] }
			]
		});
		expect(planShare(s, 'i/a', 'l/W3')).toMatchObject({
			steps: [
				{
					fields: {
						description:
							'Link: 1\nAccount: a/a\nWishlist: l/W3\nUnshared: l/W1\nUnshared: l/W2'
					}
				}
			]
		});
		expect(planShare(s, 'i/a', 'l/W1')).toMatchObject({
			steps: [
				{
					fields: {
						description: 'Link: 1\nAccount: a/a\nWishlist: l/W1\nUnshared: l/W2'
					}
				}
			]
		});
	});

	it('lets a closed Exchange stop sharing, and nothing else', () => {
		const rows = [{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W1' }];
		const closed = snap({ rows, serviceRole: 'viewer' });
		expect(planShare(closed, 'i/a', null)).toMatchObject({
			ok: true,
			steps: [{ fields: { description: 'Link: 1\nAccount: a/a\nUnshared: l/W1' } }]
		});
		expect(planShare(closed, 'i/a', 'l/W2')).toEqual({ ok: false, reason: 'closed' });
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
			visible: true,
			waitingFor: null
		});
		expect(exchangeView(shared, 'a/b').myList).toEqual({
			id: 'l/WB',
			visible: false,
			waitingFor: 'service'
		});
		const editor = snap({
			rows: [{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' }],
			shared: { 'l/WA': { service: 'admin', members: { 'a/a': 'editor' } } }
		});
		expect(exchangeView(editor, 'a/a').myList).toEqual({
			id: 'l/WA',
			visible: false,
			waitingFor: 'owner'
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
