// @ts-check
/**
 * The S4 planner cases, pure over hand-built snapshots: no djibb.
 */
import { describe, expect, it } from 'vitest';
import { formatRosterSlot } from '$lib/records/rosterSlot.js';
import { plan, planBind, planRelease, planReissue } from './plan.js';
import { exchangeView } from './view.js';

const EX = 'l/EX';
const ROSTER = 'l/ROSTER';
const SVC = 'a/hush';

/**
 * @param {object} [o]
 * @param {string} [o.serviceRole]
 * @param {boolean} [o.roster] Whether the roster exists.
 * @param {{ slotId: string, link?: number, accountId?: string | null }[]} [o.rows]
 * @param {string[]} [o.slots] Live slot item ids on the Exchange List.
 * @param {string} [o.description]
 * @returns {import('./snapshot.js').Snapshot}
 */
function snap({
	serviceRole = 'admin',
	roster = true,
	rows = [],
	slots = ['i/a', 'i/b', 'i/c'],
	description = 'Mode: open\nHush: exchange'
} = {}) {
	const rosterSlots = rows.map((r) => {
		const slot = {
			link: r.link ?? 1,
			accountId: r.accountId ?? null,
			wishlistId: null,
			lensId: null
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
				referencesEntityId: null,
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
				wishlistId: null,
				lensId: null
			})),
		claims: {},
		inboxes: {}
	};
}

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
			slots: null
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
