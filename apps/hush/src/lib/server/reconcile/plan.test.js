// @ts-check
/**
 * The S4 planner cases, pure over hand-built snapshots: no djibb.
 */
import { describe, expect, it } from 'vitest';
import { formatRosterSlot } from '$lib/records/rosterSlot.js';
import { formatClaimsHeader } from '$lib/records/claimsHeader.js';
import {
	claimsGrantWanted,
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
 * @property {string} [workspace] The Workspace the list is filed under.
 */

/**
 * @param {object} [o]
 * @param {string} [o.serviceRole]
 * @param {boolean} [o.roster] Whether the roster exists.
 * @param {{ slotId: string, link?: number, accountId?: string | null, wishlistId?: string | null, lensId?: string | null, unshared?: string[], revoked?: boolean, brought?: string[], seesClaims?: string[] }[]} [o.rows]
 * @param {string[]} [o.slots] Live slot item ids on the Exchange List.
 * @param {string} [o.description]
 * @param {Record<string, string>} [o.pointers] Slot id → the display
 *   pointer (`references_entity_id`) its Exchange List item carries now.
 * @param {Record<string, string | null | SharedSpec>} [o.shared] Shared
 *   list id → the service's role on it (or a fuller spec), or `null` when it
 *   can't read it. Absent: not read. Every account a roster row brings the
 *   list with is its `owner`, unless `members` says otherwise.
 * @param {Record<string, ClaimsSpec | null | 'unread'>} [o.claims] Wishlist
 *   id → its Claims entity: `null` for none yet, `'unread'` for not read.
 *   Every Wishlist a row names that isn't here gets one already as the
 *   roster wants it: each live giver but its giftees a `checker`, while a
 *   live row brings it; nobody otherwise.
 * @returns {import('./snapshot.js').Snapshot}
 */
function snap({
	serviceRole = 'admin',
	roster = true,
	rows = [],
	slots = ['i/a', 'i/b', 'i/c'],
	description = 'Mode: open\nHush: exchange',
	pointers = {},
	shared = {},
	claims = {}
} = {}) {
	const rosterSlots = rows.map((r) => {
		const slot = {
			link: r.link ?? 1,
			accountId: r.accountId ?? null,
			wishlistId: r.wishlistId ?? null,
			lensId: r.lensId ?? null,
			unshared: r.unshared ?? [],
			revoked: r.revoked ?? false,
			...(r.brought ? { brought: r.brought } : {}),
			...(r.seesClaims ? { seesClaims: r.seesClaims } : {})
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
						],
						workspaceId: o.workspace ?? null
					}
				];
			})
		),
		claims: claimsOf(rows, slots, claims, shared),
		inboxes: {}
	};
}

/**
 * @typedef {object} ClaimsSpec
 * @property {Record<string, string>} [members] Account → role, besides the
 *   service's `owner`.
 * @property {string[]} [giftees] Its `Giftee:` record. Default: everyone
 *   this roster brought W with (already recorded).
 */

/** Claims(W)'s id in these snapshots. @param {string} w */
const claimsId = (w) => `l/claims-${w}`;

/**
 * @param {{ slotId: string, accountId?: string | null, wishlistId?: string | null, unshared?: string[], brought?: string[], seesClaims?: string[] }[]} rows
 * @param {string[]} slots
 * @param {Record<string, ClaimsSpec | null | 'unread'>} specs
 * @param {Record<string, string | null | SharedSpec>} shared As `snap` takes it.
 * @returns {Record<string, import('./snapshot.js').ClaimsEntity>}
 */
function claimsOf(rows, slots, specs, shared) {
	/** Is W shared here (S5's rule), as `snap` builds the list's rules? @param {string} w */
	const isShared = (w) => {
		const spec = shared[w];
		if (spec === undefined || spec === null) return false;
		const o = typeof spec === 'string' ? { service: spec } : spec;
		if (o.service !== 'admin') return false;
		return rows.some((r) => {
			if (!slots.includes(r.slotId) || r.wishlistId !== w || !r.accountId) return false;
			const role = o.members?.[r.accountId] ?? 'owner';
			return role === 'owner' || role === 'admin';
		});
	};
	const liveRows = rows.filter((r) => slots.includes(r.slotId));
	const givers = [
		...new Set(liveRows.flatMap((r) => (r.accountId ? [r.accountId] : [])))
	];
	const wishlists = new Set([
		...rows.flatMap((r) => [r.wishlistId ?? null, ...(r.unshared ?? [])]),
		...Object.keys(specs)
	]);
	/** @type {Record<string, import('./snapshot.js').ClaimsEntity>} */
	const out = {};
	for (const w of wishlists) {
		if (!w) continue;
		const spec = specs[w];
		if (spec === 'unread') continue;
		/** @type {Record<string, string>} */
		let members = {};
		const ever = new Set(
			rows.flatMap((r) =>
				r.accountId &&
				(r.wishlistId === w || r.unshared?.includes(w) || r.brought?.includes(w))
					? [r.accountId]
					: []
			)
		);
		// The `Giftee:` record: everyone this roster brought W with, unless
		// the spec says otherwise (GH #204).
		const giftees = spec?.giftees ?? [...ever].sort();
		if (spec === undefined) {
			if (liveRows.some((r) => r.wishlistId === w) && isShared(w)) {
				const spec = shared[w];
				const o = typeof spec === 'string' || !spec ? {} : spec;
				/** Owners and admins of W stay out unless they opted in (GH #204). @param {string} g */
				const keeps = (g) =>
					!['owner', 'admin'].includes(o.members?.[g] ?? '') ||
					rows.some((r) => r.accountId === g && r.seesClaims?.includes(w));
				for (const g of givers) {
					if (!ever.has(g) && keeps(g)) members[g] = 'checker';
				}
			}
		} else if (spec) members = spec.members ?? {};
		const id = claimsId(w);
		out[w] = {
			id,
			olderIds: [`${id}-old`],
			audit: [],
			sections: { claims: `g/claims-${w}`, suggestions: `g/suggestions-${w}` },
			entity:
				spec === null
					? null
					: {
							id,
							name: 'Hush claims',
							description: formatClaimsHeader({ wishlistId: w, giftees }),
							rules: {
								authorized_accounts: {
									[SVC]: { role: 'owner' },
									...Object.fromEntries(
										Object.entries(members).map(([a, role]) => [
											a,
											{ role: /** @type {any} */ (role) }
										])
									)
								},
								default_role: 'restricted',
								set_by: 'user'
							},
							childIds: [],
							groups: [],
							items: []
						}
		};
	}
	return out;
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
	mode: 'atLeast',
	grant: entityId === EX ? 'exchange' : 'shared-list'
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
			grant(EX, 'a/a'),
			grant(EX, 'a/b')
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

describe('plan (Claims, S6)', () => {
	/**
	 * @param {string} w
	 * @param {string} accountId
	 * @returns {import('./steps.js').Step}
	 */
	const checker = (w, accountId) => ({
		type: 'ensureRole',
		entityId: claimsId(w),
		accountId,
		role: 'checker',
		mode: 'exact',
		grant: 'claims',
		wishlistId: w
	});
	/**
	 * @param {string} w
	 * @param {string} accountId
	 * @returns {import('./steps.js').Step}
	 */
	const out = (w, accountId) => ({
		type: 'ensureAbsent',
		entityId: claimsId(w),
		accountId
	});
	/** Steps on any Claims entity. @param {import('./steps.js').Step[]} steps */
	const onClaims = (steps) =>
		steps.filter(
			(st) => 'entityId' in st && st.entityId.startsWith('l/claims-')
		);

	// a and b each bring a Wishlist; c is a giver only.
	const twoLists = {
		rows: [
			{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
			{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
			{ slotId: 'i/c', accountId: 'a/c' }
		],
		pointers: { 'i/a': 'l/WA', 'i/b': 'l/WB' },
		shared: {
			'l/WA': { service: 'admin', granted: ['a/b', 'a/c'] },
			'l/WB': { service: 'admin', granted: ['a/a', 'a/c'] }
		}
	};

	it('creates Claims(W) with its two sections and its giftee record, records them again (a racing create keeps its own), then makes every giver but its giftees a checker (exact)', () => {
		const s = snap({ ...twoLists, claims: { 'l/WA': null, 'l/WB': null } });
		expect(onClaims(plan(s, NOW))).toEqual([
			{
				type: 'createOwned',
				entityId: claimsId('l/WA'),
				olderIds: [`${claimsId('l/WA')}-old`],
				init: {
					name: 'Hush claims',
					description: 'Hush claims for: l/WA\nGiftee: a/a',
					sections: [
						{ id: 'g/claims-l/WA', name: 'Claims' },
						{ id: 'g/suggestions-l/WA', name: 'Suggestions' }
					]
				}
			},
			{
				type: 'createOwned',
				entityId: claimsId('l/WB'),
				olderIds: [`${claimsId('l/WB')}-old`],
				init: {
					name: 'Hush claims',
					description: 'Hush claims for: l/WB\nGiftee: a/b',
					sections: [
						{ id: 'g/claims-l/WB', name: 'Claims' },
						{ id: 'g/suggestions-l/WB', name: 'Suggestions' }
					]
				}
			},
			{ type: 'ensureGiftees', entityId: claimsId('l/WA'), wishlistId: 'l/WA', accounts: ['a/a'] },
			{ type: 'ensureGiftees', entityId: claimsId('l/WB'), wishlistId: 'l/WB', accounts: ['a/b'] },
			checker('l/WA', 'a/b'),
			checker('l/WA', 'a/c'),
			checker('l/WB', 'a/a'),
			checker('l/WB', 'a/c')
		]);
	});

	it('plans nothing on Claims already as the roster wants them', () => {
		expect(onClaims(plan(snap(twoLists), NOW))).toEqual([]);
	});

	it('plans nothing on a Claims entity it did not read', () => {
		const s = snap({ ...twoLists, claims: { 'l/WA': 'unread', 'l/WB': 'unread' } });
		expect(onClaims(plan(s, NOW))).toEqual([]);
	});

	it('grants nobody on Claims(W) until W is shared here, but makes it at once with its giftee record (GH #204)', () => {
		const s = snap({
			...twoLists,
			// WA: the service isn't admin; WB: unreadable.
			shared: { 'l/WA': 'viewer', 'l/WB': null },
			claims: { 'l/WA': { members: {} }, 'l/WB': null }
		});
		const steps = onClaims(plan(s, NOW));
		expect(steps.map((st) => st.type)).toEqual(['createOwned', 'ensureGiftees']);
		expect(steps[1]).toMatchObject({ entityId: claimsId('l/WB'), accounts: ['a/b'] });
	});

	it('records a giftee missing from an existing Claims(W), before any grant', () => {
		const s = snap({
			...twoLists,
			claims: { 'l/WA': { members: {}, giftees: [] } }
		});
		const steps = onClaims(plan(s, NOW));
		expect(steps[0]).toEqual({
			type: 'ensureGiftees',
			entityId: claimsId('l/WA'),
			wishlistId: 'l/WA',
			accounts: ['a/a']
		});
		expect(steps.slice(1)).toEqual([checker('l/WA', 'a/b'), checker('l/WA', 'a/c')]);
	});

	it('keeps anyone Claims(W) records as a giftee out, though this roster never saw them bring W (another Exchange did)', () => {
		const s = snap({
			...twoLists,
			claims: {
				'l/WA': { members: { 'a/c': 'checker' }, giftees: ['a/a', 'a/c'] }
			}
		});
		expect(onClaims(plan(s, NOW))).toEqual([out('l/WA', 'a/c'), checker('l/WA', 'a/b')]);
		expect(claimsGrantWanted(s, 'l/WA', 'a/c')).toBe(false);
		// Even an owner or admin of W who opted in here.
		const opted = snap({
			...twoLists,
			rows: twoLists.rows.map((r) =>
				r.slotId === 'i/c' ? { ...r, seesClaims: ['l/WA'] } : r
			),
			shared: {
				...twoLists.shared,
				'l/WA': { service: 'admin', granted: ['a/b', 'a/c'], members: { 'a/c': 'admin' } }
			},
			claims: { 'l/WA': { members: {}, giftees: ['a/a', 'a/c'] } }
		});
		expect(claimsGrantWanted(opted, 'l/WA', 'a/c')).toBe(false);
	});

	it('records giftees even on a closed Exchange, and for a W only a removed line brought', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a' },
				{ slotId: 'i/gone', accountId: 'a/g', wishlistId: 'l/WG' }
			],
			serviceRole: 'viewer',
			claims: { 'l/WG': { members: {}, giftees: [] } }
		});
		expect(onClaims(plan(s, NOW))).toEqual([
			{ type: 'ensureGiftees', entityId: claimsId('l/WG'), wishlistId: 'l/WG', accounts: ['a/g'] }
		]);
	});

	it('an editor’s link gives nobody Claims(W), and takes back what this Exchange’s givers hold', () => {
		const s = snap({
			...twoLists,
			shared: {
				// a/a only edits WA; its owner is someone else.
				'l/WA': { service: 'admin', members: { 'a/a': 'editor', 'a/v': 'owner' } },
				'l/WB': { service: 'admin', granted: ['a/a', 'a/c'] }
			},
			claims: {
				'l/WA': { members: { 'a/b': 'checker', 'a/c': 'checker', 'a/x': 'checker' } }
			}
		});
		// a/x reaches WA through another Exchange: not this one's to take.
		expect(onClaims(plan(s, NOW))).toEqual([out('l/WA', 'a/b'), out('l/WA', 'a/c')]);
	});

	it('a linker demoted below admin: the next reconcile takes Claims back, as it takes viewer back', () => {
		const s = snap({
			...twoLists,
			shared: {
				'l/WA': { service: 'admin', granted: ['a/b', 'a/c'], members: { 'a/a': 'editor', 'a/v': 'owner' } },
				'l/WB': { service: 'admin', granted: ['a/a', 'a/c'] }
			},
			claims: { 'l/WA': { members: { 'a/b': 'checker', 'a/c': 'checker' } } }
		});
		const steps = plan(s, NOW);
		expect(ofType(onClaims(steps), 'ensureAbsent')).toEqual([
			out('l/WA', 'a/b'),
			out('l/WA', 'a/c')
		]);
		expect(ofType(steps, 'ensureAbsent').filter((st) => st.entityId === 'l/WA')).toEqual([
			revoke('l/WA', 'a/b'),
			revoke('l/WA', 'a/c')
		]);
	});

	it('takes nothing back on a W whose list rules weren’t read', () => {
		const s = snap({
			...twoLists,
			shared: {},
			claims: { 'l/WA': { members: { 'a/b': 'checker' } } }
		});
		expect(onClaims(plan(s, NOW))).toEqual([]);
	});

	it('sets a giver holding another role back to checker', () => {
		const s = snap({
			...twoLists,
			claims: { 'l/WA': { members: { 'a/b': 'checker', 'a/c': 'editor' } } }
		});
		expect(onClaims(plan(s, NOW))).toEqual([checker('l/WA', 'a/c')]);
	});

	it('takes any role a giftee holds on their own Claims away, before any grant', () => {
		const s = snap({
			...twoLists,
			claims: {
				'l/WA': { members: { 'a/a': 'viewer', 'a/b': 'checker' } }
			}
		});
		expect(onClaims(plan(s, NOW))).toEqual([
			out('l/WA', 'a/a'),
			checker('l/WA', 'a/c')
		]);
	});

	it('never grants a giftee: a couple bringing one Wishlist are both left out', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/W' },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/W' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			shared: { 'l/W': 'admin' },
			claims: { 'l/W': null }
		});
		expect(ofType(onClaims(plan(s, NOW)), 'ensureRole')).toEqual([
			checker('l/W', 'a/c')
		]);
	});

	it('a child’s list whose line has no account isn’t shared (S5’s rule): its Claims are made, but nobody is granted', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', wishlistId: 'l/KID' },
				{ slotId: 'i/b', accountId: 'a/parent' }
			],
			shared: { 'l/KID': 'admin' },
			claims: { 'l/KID': null }
		});
		expect(onClaims(plan(s, NOW)).map((st) => st.type)).toEqual(['createOwned']);
	});

	it('never makes a giver of someone this roster has brought W with, even after they stopped', () => {
		// A couple: a stopped sharing W (a tombstone on a's line) while b
		// still brings it. a stays out of Claims(W).
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', unshared: ['l/W'] },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/W' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			shared: { 'l/W': 'admin' },
			claims: { 'l/W': { members: { 'a/a': 'checker' } } }
		});
		const steps = onClaims(plan(s, NOW));
		expect(steps).toEqual([out('l/W', 'a/a'), checker('l/W', 'a/c')]);
	});

	it('keeps them out once the tombstone is written off too: `Brought:` lasts (GH #205)', () => {
		const rows = [
			{ slotId: 'i/a', accountId: 'a/a', brought: ['l/W'] },
			{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/W' },
			{ slotId: 'i/c', accountId: 'a/c' }
		];
		const s = snap({ rows, shared: { 'l/W': 'admin' }, claims: { 'l/W': { members: {} } } });
		expect(onClaims(plan(s, NOW))).toEqual([checker('l/W', 'a/c')]);
		expect(claimsGrantWanted(s, 'l/W', 'a/a')).toBe(false);
	});

	it('a tombstone on a list someone else still brings is dropped, but its bringer stays out of the Claims', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', unshared: ['l/W'], brought: ['l/W'] },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/W' },
				{ slotId: 'i/c', accountId: 'a/c' }
			],
			shared: { 'l/W': 'admin' },
			claims: { 'l/W': { members: { 'a/c': 'checker' } } }
		});
		const steps = plan(s, NOW);
		expect(rosterWrites(steps)).toEqual([
			expect.objectContaining({
				itemId: 'i/roster-i/a',
				fields: { description: 'Link: 1\nAccount: a/a\nBrought: l/W' }
			})
		]);
		expect(onClaims(steps)).toEqual([]);
	});

	it('on a closed Exchange creates nothing and grants nothing, but still takes a giftee out', () => {
		const s = snap({
			...twoLists,
			serviceRole: 'viewer',
			claims: { 'l/WA': { members: { 'a/a': 'checker' } }, 'l/WB': null }
		});
		expect(onClaims(plan(s, NOW))).toEqual([out('l/WA', 'a/a')]);
	});

	it('revokes every checker on a tombstoned W’s Claims, and keeps the tombstone until read clean', () => {
		const rows = [
			{ slotId: 'i/a', accountId: 'a/a', unshared: ['l/WA'] },
			{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
			{ slotId: 'i/c', accountId: 'a/c' }
		];
		const owed = snap({
			rows,
			shared: { 'l/WA': 'admin' },
			claims: { 'l/WA': { members: { 'a/b': 'checker', 'a/c': 'checker' } } }
		});
		const steps = plan(owed, NOW);
		expect(ofType(onClaims(steps), 'ensureAbsent')).toEqual([
			out('l/WA', 'a/b'),
			out('l/WA', 'a/c')
		]);
		expect(rosterWrites(steps)).toEqual([]);

		const clean = snap({
			rows,
			shared: { 'l/WA': 'admin' },
			claims: { 'l/WA': { members: {} } }
		});
		expect(rosterWrites(plan(clean, NOW))).toEqual([
			expect.objectContaining({
				itemId: 'i/roster-i/a',
				fields: { description: 'Link: 1\nAccount: a/a' }
			})
		]);
	});

	it('keeps a tombstone whose Claims were not read, even with the list itself clean', () => {
		const s = snap({
			rows: [{ slotId: 'i/a', accountId: 'a/a', unshared: ['l/WA'] }],
			shared: { 'l/WA': 'admin' },
			claims: { 'l/WA': 'unread' }
		});
		expect(rosterWrites(plan(s, NOW))).toEqual([]);
	});

	it('a removed slot loses checker on every Claims here, and its own W’s Claims are revoked from everyone; marked only once clean', () => {
		const cGone = {
			...twoLists,
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' },
				{ slotId: 'i/c', accountId: 'a/c', wishlistId: 'l/WC' }
			],
			slots: ['i/a', 'i/b'],
			// The lists themselves are already clean.
			shared: {
				'l/WA': { service: 'admin', granted: ['a/b'] },
				'l/WB': { service: 'admin', granted: ['a/a'] },
				'l/WC': 'admin'
			}
		};
		const owed = snap({
			...cGone,
			claims: {
				'l/WA': { members: { 'a/b': 'checker', 'a/c': 'checker' } },
				'l/WB': { members: { 'a/a': 'checker', 'a/c': 'checker' } },
				'l/WC': { members: { 'a/a': 'checker', 'a/b': 'checker' } }
			}
		});
		const steps = plan(owed, NOW);
		expect(ofType(onClaims(steps), 'ensureAbsent')).toEqual([
			out('l/WA', 'a/c'),
			out('l/WB', 'a/c'),
			out('l/WC', 'a/a'),
			out('l/WC', 'a/b')
		]);
		expect(ofType(onClaims(steps), 'ensureRole')).toEqual([]);
		expect(rosterWrites(steps)).toEqual([]);

		const clean = snap({
			...cGone,
			claims: {
				'l/WA': { members: { 'a/b': 'checker' } },
				'l/WB': { members: { 'a/a': 'checker' } },
				'l/WC': { members: {} }
			}
		});
		expect(rosterWrites(plan(clean, NOW))).toEqual([
			expect.objectContaining({
				itemId: 'i/roster-i/c',
				fields: {
					description: 'Link: 1\nAccount: a/c\nWishlist: l/WC\nRevoked: yes'
				}
			})
		]);
	});

	it('is pure: the same snapshot gives the same plan', () => {
		const s = snap({ ...twoLists, claims: { 'l/WA': null, 'l/WB': null } });
		const frozen = structuredClone(s);
		expect(plan(s, NOW)).toEqual(plan(s, NOW));
		expect(s).toEqual(frozen);
	});
});

describe('plan (Claims: owners and admins of W, GH #204)', () => {
	/** @param {string} w @param {string} accountId @returns {import('./steps.js').Step} */
	const checker = (w, accountId) => ({
		type: 'ensureRole',
		entityId: claimsId(w),
		accountId,
		role: 'checker',
		mode: 'exact',
		grant: 'claims',
		wishlistId: w
	});
	/** @param {string} w @param {string} accountId @returns {import('./steps.js').Step} */
	const out = (w, accountId) => ({
		type: 'ensureAbsent',
		entityId: claimsId(w),
		accountId
	});
	/** @param {import('./steps.js').Step[]} steps */
	const onClaims = (steps) =>
		steps.filter((st) => 'entityId' in st && st.entityId.startsWith('l/claims-'));

	// a/a brings WA (its owner); a/c is a co-admin of WA (a parent, say)
	// and a giver here; a/b is an ordinary giver.
	/**
	 * @param {{ cOpts?: { seesClaims?: string[], brought?: string[] }, members?: Record<string, string | null>, workspace?: string, claimed?: Record<string, string>, wa?: null }} [o]
	 */
	const parent = ({ cOpts = {}, members = {}, workspace, claimed = {}, wa } = {}) =>
		snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
				{ slotId: 'i/b', accountId: 'a/b' },
				{ slotId: 'i/c', accountId: 'a/c', ...cOpts }
			],
			shared: {
				'l/WA':
					wa === null
						? null
						: {
								service: 'admin',
								granted: ['a/b', 'a/c'],
								members: { 'a/c': 'admin', ...members },
								...(workspace ? { workspace } : {})
							}
			},
			claims: { 'l/WA': { members: claimed } }
		});

	it('keeps an owner or admin of W out of Claims(W) by default, and takes a role they hold away', () => {
		expect(onClaims(plan(parent(), NOW))).toEqual([checker('l/WA', 'a/b')]);
		expect(
			onClaims(plan(parent({ claimed: { 'a/b': 'checker', 'a/c': 'checker' } }), NOW))
		).toEqual([out('l/WA', 'a/c')]);
		expect(claimsGrantWanted(parent(), 'l/WA', 'a/c')).toBe(false);
	});

	it('grants an owner or admin who opted in here (`Sees claims:`)', () => {
		const s = parent({ cOpts: { seesClaims: ['l/WA'] }, claimed: { 'a/b': 'checker' } });
		expect(onClaims(plan(s, NOW))).toEqual([checker('l/WA', 'a/c')]);
		expect(claimsGrantWanted(s, 'l/WA', 'a/c')).toBe(true);
	});

	it('an opt-in for another list counts for nothing', () => {
		const s = parent({ cOpts: { seesClaims: ['l/OTHER'] }, claimed: { 'a/b': 'checker' } });
		expect(onClaims(plan(s, NOW))).toEqual([]);
	});

	it('opting out takes the role back at the next reconcile', () => {
		const s = parent({ claimed: { 'a/b': 'checker', 'a/c': 'checker' } });
		expect(onClaims(plan(s, NOW))).toEqual([out('l/WA', 'a/c')]);
	});

	it('a giver promoted to admin on W after their grant loses it at the next reconcile', () => {
		const s = parent({ members: { 'a/b': 'admin' }, claimed: { 'a/b': 'checker' } });
		expect(onClaims(plan(s, NOW))).toEqual([out('l/WA', 'a/b')]);
		const owner = parent({ members: { 'a/b': 'owner' }, claimed: { 'a/b': 'checker' } });
		expect(onClaims(plan(owner, NOW))).toEqual([out('l/WA', 'a/b')]);
	});

	it('never honours an opt-in by someone who brought W, here or before', () => {
		const bringer = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA', seesClaims: ['l/WA'] },
				{ slotId: 'i/b', accountId: 'a/b' }
			],
			shared: { 'l/WA': { service: 'admin', granted: ['a/b'] } },
			claims: { 'l/WA': { members: { 'a/b': 'checker' } } }
		});
		expect(onClaims(plan(bringer, NOW))).toEqual([]);
		expect(claimsGrantWanted(bringer, 'l/WA', 'a/a')).toBe(false);
		const before = parent({
			cOpts: { seesClaims: ['l/WA'], brought: ['l/WA'] },
			claimed: { 'a/b': 'checker' }
		});
		expect(onClaims(plan(before, NOW))).toEqual([]);
	});

	it('grants nothing on Claims(W) when W’s rules can’t be read', () => {
		expect(onClaims(plan(parent({ wa: null, claimed: {} }), NOW))).toEqual([]);
		expect(claimsGrantWanted(parent({ wa: null }), 'l/WA', 'a/b')).toBe(false);
	});

	it('fails closed for a W filed under a Workspace, whose admins the service can’t see, and takes back what this Exchange’s givers hold', () => {
		const s = parent({ workspace: 'w/Family', claimed: { 'a/b': 'checker' } });
		expect(onClaims(plan(s, NOW))).toEqual([out('l/WA', 'a/b')]);
		expect(claimsGrantWanted(s, 'l/WA', 'a/b')).toBe(false);
	});
});

describe('claimsGrantWanted', () => {
	const rows = [
		{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA' },
		{ slotId: 'i/b', accountId: 'a/b' },
		{ slotId: 'i/c', accountId: 'a/c', unshared: ['l/WA'] }
	];

	const shared = { 'l/WA': 'admin' };

	it('holds for a live giver who isn’t (and wasn’t, here) one of W’s giftees, while W is shared', () => {
		expect(claimsGrantWanted(snap({ rows, shared }), 'l/WA', 'a/b')).toBe(true);
	});

	it('fails for a giftee, someone who brought W before, a removed slot, an outsider, a W nobody brings, and a closed Exchange', () => {
		expect(claimsGrantWanted(snap({ rows, shared }), 'l/WA', 'a/a')).toBe(false);
		expect(claimsGrantWanted(snap({ rows, shared }), 'l/WA', 'a/c')).toBe(false);
		expect(
			claimsGrantWanted(snap({ rows, shared, slots: ['i/a', 'i/c'] }), 'l/WA', 'a/b')
		).toBe(false);
		expect(claimsGrantWanted(snap({ rows, shared }), 'l/WA', 'a/x')).toBe(false);
		expect(claimsGrantWanted(snap({ rows, shared }), 'l/WZ', 'a/b')).toBe(false);
		expect(
			claimsGrantWanted(snap({ rows, shared, serviceRole: 'viewer' }), 'l/WA', 'a/b')
		).toBe(false);
	});

	it('fails when W isn’t shared here: not read, the service not admin, or an editor’s link', () => {
		expect(claimsGrantWanted(snap({ rows }), 'l/WA', 'a/b')).toBe(false);
		expect(claimsGrantWanted(snap({ rows, shared: { 'l/WA': 'viewer' } }), 'l/WA', 'a/b')).toBe(false);
		expect(
			claimsGrantWanted(
				snap({
					rows,
					shared: { 'l/WA': { service: 'admin', members: { 'a/a': 'editor', 'a/v': 'owner' } } }
				}),
				'l/WA',
				'a/b'
			)
		).toBe(false);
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
						description:
							'Link: 1\nAccount: a/a\nWishlist: l/W2\nUnshared: l/L1\nBrought: l/L1'
					}
				}
			]
		});
		expect(planShare(s, 'i/a', null)).toMatchObject({
			ok: true,
			steps: [
				{
					fields: {
						description: 'Link: 1\nAccount: a/a\nUnshared: l/L1\nBrought: l/L1'
					}
				}
			]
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
							'Link: 1\nAccount: a/a\nWishlist: l/W3\nUnshared: l/W1\nUnshared: l/W2\nBrought: l/W2'
					}
				}
			]
		});
		// Brought back: no tombstone for it, but the one it leaves is
		// remembered for good.
		expect(planShare(s, 'i/a', 'l/W1')).toMatchObject({
			steps: [
				{
					fields: {
						description:
							'Link: 1\nAccount: a/a\nWishlist: l/W1\nUnshared: l/W2\nBrought: l/W2'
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
			steps: [
				{
					fields: { description: 'Link: 1\nAccount: a/a\nUnshared: l/W1\nBrought: l/W1' }
				}
			]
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

	it('clears the line’s opt-ins when its account changes, on release or on a new bind', () => {
		const s = snap({
			rows: [{ slotId: 'i/a', accountId: 'a/a', seesClaims: ['l/W'] }]
		});
		expect(planRelease(s, 'i/a', 'a/a')).toMatchObject([
			{ fields: { description: 'Link: 1' } }
		]);
		const unbound = snap({ rows: [{ slotId: 'i/a', seesClaims: ['l/W'] }] });
		expect(planBind(unbound, 'i/a', 'a/new')).toMatchObject({
			ok: true,
			steps: [{ fields: { description: 'Link: 1\nAccount: a/new' } }]
		});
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
			],
			seesClaims: [],
			giftOf: [],
			claimsOff: {}
		});
		expect(exchangeView(s, 'a/a')).toEqual({
			exchangeId: EX,
			open: true,
			organizer: false,
			mySlotId: 'i/a',
			myList: null,
			slots: null,
			seesClaims: [],
			giftOf: [],
			claimsOff: {}
		});
	});

	it('tells a caller which lists they are a giftee of (here, before, or recorded on Claims), and which lists have claims off', () => {
		const s = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', wishlistId: 'l/WA', brought: ['l/OLD'] },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' }
			],
			shared: { 'l/WB': { service: 'admin', workspace: 'w/Family' } },
			claims: { 'l/WB': { members: {}, giftees: ['a/b', 'a/a'] } }
		});
		expect(exchangeView(s, 'a/a').giftOf).toEqual(['l/OLD', 'l/WA', 'l/WB']);
		expect(exchangeView(s, 'a/b').giftOf).toEqual(['l/WB']);
		expect(exchangeView(s, 'a/a').claimsOff).toEqual({ 'l/WB': 'workspace' });
	});

	it('tells a participant which lists’ claims they opted in to see, and nobody else', () => {
		const opted = snap({
			rows: [
				{ slotId: 'i/a', accountId: 'a/a', seesClaims: ['l/WB'] },
				{ slotId: 'i/b', accountId: 'a/b', wishlistId: 'l/WB' }
			]
		});
		expect(exchangeView(opted, 'a/a').seesClaims).toEqual(['l/WB']);
		expect(exchangeView(opted, 'a/b').seesClaims).toEqual([]);
		expect(exchangeView(opted, 'a/org').seesClaims).toEqual([]);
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
