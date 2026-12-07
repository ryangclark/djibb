// @ts-check
/**
 * S4 end to end over the in-memory djibb (issue #132): the Organizer opens
 * an Exchange with three slots, two other accounts each join through their
 * own link and land as `viewer`s, a reused link is refused, and so is a
 * second slot for the same account.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryDjibb } from './djibb/memory.js';
import {
	GatewayError,
	SERVICE_ACCOUNT_ID,
	initListMutation
} from './djibb/gateway.js';
import { ids } from './ids.js';
import { formatJoinCode, parseJoinCode } from './joinCode.js';
import { formatExchangeSettings } from '$lib/records/exchangeSettings.js';
import {
	Refusal,
	bindSelf,
	linkForSlot,
	previewJoin,
	reconcileExchange,
	redeemJoin
} from './exchanges.js';

const ring = { current: 'A', keys: { A: 'test-key-A-0123456789abcdef' } };

/**
 * The same context, recording every entity read and audit-log read.
 *
 * @param {import('./exchanges.js').ServiceContext} ctx
 */
function counting(ctx) {
	/** @type {string[]} */
	const reads = [];
	/** @type {string[]} */
	const audits = [];
	const gateway = {
		...ctx.gateway,
		/** @param {string} id */
		readEntity: (id) => {
			reads.push(id);
			return ctx.gateway.readEntity(id);
		},
		/** @param {string} id */
		readAudit: (id) => {
			audits.push(id);
			return ctx.gateway.readAudit(id);
		}
	};
	return { ctx: { ...ctx, gateway }, reads, audits };
}

const EX = 'l/TestBirthdayExchangeA';
const ORG = 'a/ryan';
const MAY = 'a/may';
const JOE = 'a/joe';
const SLOT = {
	ryan: 'i/SlotRyanAAAAAAAAAAAAA',
	may: 'i/SlotMayAAAAAAAAAAAAAA',
	joe: 'i/SlotJoeAAAAAAAAAAAAAA'
};

/** @param {string} id @param {string} name */
const slotItem = (id, name) => ({
	name: /** @type {const} */ ('createListItem'),
	args: {
		item: {
			type: 'item',
			id,
			name,
			description: '',
			parent_element_ref: EX,
			references_entity_id: null,
			value: { value: 0, target_value: 1, max_value: 1, unit: '' },
			time_created: '2026-12-06T00:00:00.000Z',
			time_updated: '2026-12-06T00:00:00.000Z',
			time_deleted: null,
			version: 0
		}
	}
});

/**
 * The Organizer's client: creates "Test Birthday" (2027), makes the service
 * `admin`, and adds three slots.
 */
async function openExchange() {
	const world = createMemoryDjibb();
	await world.gateway(ORG).apply(EX, [
		initListMutation(EX, {
			name: 'Test Birthday',
			description: formatExchangeSettings({
				notes: '',
				date: '2027-03-14',
				timeZone: 'America/Denver',
				mode: 'open',
				signing: 'now',
				organizer: 'Ryan',
				extra: []
			})
		}),
		slotItem(SLOT.ryan, 'Ryan'),
		slotItem(SLOT.may, 'Aunt May'),
		slotItem(SLOT.joe, 'Cousin Joe')
	]);
	world.setRole(EX, SERVICE_ACCOUNT_ID, 'admin');
	const ctx = { gateway: world.gateway(SERVICE_ACCOUNT_ID), ids: ids(ring) };
	return { world, ctx };
}

/**
 * @param {Promise<unknown>} p
 * @returns {Promise<Refusal>}
 */
async function refused(p) {
	try {
		await p;
	} catch (err) {
		if (err instanceof Refusal) return err;
		throw err;
	}
	throw new Error('expected a refusal');
}

/** @param {import('./djibb/memory.js').MemoryDjibb} world @param {string} account */
const roleOn = (world, account) =>
	world.entities.get(EX)?.rules.authorized_accounts[account]?.role ?? null;

describe('Open Exchange with join links', () => {
	it('done: two accounts join through their own links and land as viewers; reuse and a second slot are refused', async () => {
		const { world, ctx } = await openExchange();

		const first = await reconcileExchange(ctx, EX, ORG);
		expect(first.organizer).toBe(true);
		expect(first.slots).toEqual([
			{ slotId: SLOT.joe, joined: false },
			{ slotId: SLOT.may, joined: false },
			{ slotId: SLOT.ryan, joined: false }
		]);

		const mayLink = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const joeLink = await linkForSlot(ctx, EX, SLOT.joe, ORG);
		expect(mayLink.code).not.toBe(joeLink.code);
		// Copy again: the same link until it is used or reissued.
		expect((await linkForSlot(ctx, EX, SLOT.may, ORG)).code).toBe(mayLink.code);

		// Before sign-in: the Exchange, the Organizer, the date and the slot.
		expect(await previewJoin(ctx, mayLink.code)).toEqual({
			exchange: 'Test Birthday · 2027',
			organizer: 'Ryan',
			date: '2027-03-14',
			slot: 'Aunt May'
		});

		expect(await redeemJoin(ctx, mayLink.code, MAY)).toEqual({
			exchangeId: EX,
			slotId: SLOT.may
		});
		expect(await redeemJoin(ctx, joeLink.code, JOE)).toEqual({
			exchangeId: EX,
			slotId: SLOT.joe
		});
		expect(roleOn(world, MAY)).toBe('viewer');
		expect(roleOn(world, JOE)).toBe('viewer');

		// They land on the grid: they can read the Exchange and its people.
		const seen = await world.gateway(MAY).readEntity(EX);
		expect(seen?.items.map((i) => i.name).sort()).toEqual([
			'Aunt May',
			'Cousin Joe',
			'Ryan'
		]);
		const mayView = await reconcileExchange(ctx, EX, MAY);
		expect(mayView).toMatchObject({ organizer: false, mySlotId: SLOT.may });
		expect(mayView.slots).toBeNull();

		// A reused link is refused, before and after sign-in.
		expect((await refused(previewJoin(ctx, mayLink.code))).reason).toBe('used');
		expect(
			(await refused(redeemJoin(ctx, mayLink.code, 'a/stranger'))).reason
		).toBe('used');
		expect(roleOn(world, 'a/stranger')).toBeNull();

		// A second slot for the same account is refused, naming the first.
		const ryanLink = await linkForSlot(ctx, EX, SLOT.ryan, ORG);
		const second = await refused(redeemJoin(ctx, ryanLink.code, MAY));
		expect(second.reason).toBe('elsewhere');
		expect(second.detail).toEqual({ slot: 'Aunt May' });

		const after = await reconcileExchange(ctx, EX, ORG);
		expect(after.slots).toEqual([
			{ slotId: SLOT.joe, joined: true },
			{ slotId: SLOT.may, joined: true },
			{ slotId: SLOT.ryan, joined: false }
		]);
	});

	it('opening your own link again is not a reuse', async () => {
		const { ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		await redeemJoin(ctx, code, MAY);
		expect(await redeemJoin(ctx, code, MAY)).toEqual({
			exchangeId: EX,
			slotId: SLOT.may
		});
	});

	it('reissuing kills the old link', async () => {
		const { ctx } = await openExchange();
		const old = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const fresh = await linkForSlot(ctx, EX, SLOT.may, ORG, { reissue: true });
		expect(fresh.code).not.toBe(old.code);
		expect((await refused(previewJoin(ctx, old.code))).reason).toBe(
			'invalid-link'
		);
		expect((await refused(redeemJoin(ctx, old.code, MAY))).reason).toBe(
			'invalid-link'
		);
		expect((await redeemJoin(ctx, fresh.code, MAY)).slotId).toBe(SLOT.may);
		// A joined slot has no link to hand out.
		expect((await refused(linkForSlot(ctx, EX, SLOT.may, ORG))).reason).toBe(
			'joined'
		);
	});

	it('refuses a forged, malformed or retargeted code', async () => {
		const { ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const parsed = /** @type {import('./joinCode.js').JoinCode} */ (
			parseJoinCode(code)
		);
		const flipped = parsed.secret.at(-1) === 'A' ? 'B' : 'A';
		for (const bad of [
			formatJoinCode({
				...parsed,
				secret: parsed.secret.slice(0, -1) + flipped
			}),
			formatJoinCode({ ...parsed, slotId: SLOT.joe }),
			formatJoinCode({ ...parsed, exchangeId: 'l/SomeOtherListAAAAAAAA' }),
			formatJoinCode({ ...parsed, generation: 2 }),
			'not a code'
		]) {
			expect((await refused(previewJoin(ctx, bad))).reason).toBe(
				'invalid-link'
			);
			expect((await refused(redeemJoin(ctx, bad, MAY))).reason).toBe(
				'invalid-link'
			);
		}
	});

	it('refuses a forged code before reading anything from djibb', async () => {
		const { ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const parsed = /** @type {import('./joinCode.js').JoinCode} */ (
			parseJoinCode(code)
		);
		const counted = counting(ctx);
		const forged = formatJoinCode({
			...parsed,
			secret:
				parsed.secret.slice(0, -1) + (parsed.secret.at(-1) === 'A' ? 'B' : 'A')
		});
		await refused(previewJoin(counted.ctx, forged));
		await refused(redeemJoin(counted.ctx, forged, MAY));
		await refused(previewJoin(counted.ctx, 'not a code'));
		expect(counted.reads).toEqual([]);
	});

	it('reads no audit log for the preview, a join or a link', async () => {
		const { ctx } = await openExchange();
		await reconcileExchange(ctx, EX, ORG); // the roster exists
		const counted = counting(ctx);
		const { code } = await linkForSlot(counted.ctx, EX, SLOT.may, ORG);
		await previewJoin(counted.ctx, code);
		await redeemJoin(counted.ctx, code, MAY);
		expect(counted.audits).toEqual([]);
	});

	it('answers a List the service may not read (403) as an invalid link, not an error', async () => {
		const { ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const denied = {
			...ctx,
			gateway: {
				...ctx.gateway,
				/** @param {string} id */
				readEntity: async (id) => {
					if (id === EX)
						throw new GatewayError('forbidden', `read ${id}: 403`, {
							status: 403
						});
					return ctx.gateway.readEntity(id);
				}
			}
		};
		expect((await refused(previewJoin(denied, code))).reason).toBe(
			'invalid-link'
		);
		expect((await refused(redeemJoin(denied, code, MAY))).reason).toBe(
			'invalid-link'
		);
		expect((await refused(linkForSlot(denied, EX, SLOT.may, ORG))).reason).toBe(
			'not-found'
		);
	});

	it('a card deleted and re-added: the old account can join the new slot', async () => {
		const { world, ctx } = await openExchange();
		const first = await linkForSlot(ctx, EX, SLOT.may, ORG);
		await redeemJoin(ctx, first.code, MAY);
		// The Organizer deletes May's card and adds her again.
		/** @type {any} */ (world.entities.get(EX)).elements.get(
			SLOT.may
		).archived = true;
		const NEW_MAY = 'i/SlotMayAgainAAAAAAAAA';
		await world.gateway(ORG).apply(EX, [slotItem(NEW_MAY, 'Aunt May')]);
		const again = await linkForSlot(ctx, EX, NEW_MAY, ORG);
		expect(await redeemJoin(ctx, again.code, MAY)).toEqual({
			exchangeId: EX,
			slotId: NEW_MAY
		});
		expect((await reconcileExchange(ctx, EX, MAY)).mySlotId).toBe(NEW_MAY);
	});

	it('only the Organizer and co-organizers get links', async () => {
		const { world, ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		await redeemJoin(ctx, code, MAY);
		expect((await refused(linkForSlot(ctx, EX, SLOT.joe, MAY))).reason).toBe(
			'not-organizer'
		);
		world.setRole(EX, 'a/coorg', 'admin');
		expect((await linkForSlot(ctx, EX, SLOT.joe, 'a/coorg')).code).toBeTruthy();
	});

	it('never stores or writes a link', async () => {
		const { world, ctx } = await openExchange();
		const codes = [
			(await linkForSlot(ctx, EX, SLOT.may, ORG)).code,
			(await linkForSlot(ctx, EX, SLOT.joe, ORG, { reissue: true })).code
		];
		await redeemJoin(ctx, codes[0], MAY);
		const everything = JSON.stringify(
			[...world.entities.values()].map((e) => ({
				...e,
				elements: [...e.elements.values()]
			}))
		);
		for (const code of codes) {
			const secret = /** @type {any} */ (parseJoinCode(code)).secret;
			expect(everything).not.toContain(secret);
		}
	});

	it('one link redeemed by two accounts at once binds exactly one', async () => {
		const { world, ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const results = await Promise.allSettled([
			redeemJoin(ctx, code, MAY),
			redeemJoin(ctx, code, 'a/stranger')
		]);
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
		const viewers = [MAY, 'a/stranger'].filter(
			(a) => roleOn(world, a) === 'viewer'
		);
		expect(viewers).toHaveLength(1);
	});

	it('a join that loses the race to another account is refused as used, and grants nothing', async () => {
		const { world, ctx } = await openExchange();
		await reconcileExchange(ctx, EX, ORG); // the roster exists
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const rosterId = await ctx.ids.roster(EX);
		const lineId = await ctx.ids.rosterSlot(EX, SLOT.may);
		// Just before May's write lands, a stranger's lands at the same line.
		world.interleave(() => {
			/** @type {any} */ (world.entities.get(rosterId)).elements.set(lineId, {
				type: 'item',
				id: lineId,
				name: SLOT.may,
				description: 'Link: 1\nAccount: a/stranger',
				parentId: rosterId,
				childIds: [],
				referencesEntityId: null,
				value: { value: 0, target_value: 0, unit: '' },
				archived: false
			});
		});
		const lost = await refused(redeemJoin(ctx, code, MAY));
		expect(lost.reason).toBe('used');
		expect(roleOn(world, MAY)).toBeNull();
	});

	it('a join that races the same account into another slot backs out of its own', async () => {
		const { world, ctx } = await openExchange();
		await reconcileExchange(ctx, EX, ORG);
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const rosterId = await ctx.ids.roster(EX);
		const joeLine = await ctx.ids.rosterSlot(EX, SLOT.joe);
		world.interleave(() => {
			/** @type {any} */ (world.entities.get(rosterId)).elements.set(joeLine, {
				type: 'item',
				id: joeLine,
				name: SLOT.joe,
				description: `Link: 1\nAccount: ${MAY}`,
				parentId: rosterId,
				childIds: [],
				referencesEntityId: null,
				value: { value: 0, target_value: 0, unit: '' },
				archived: false
			});
		});
		const lost = await refused(redeemJoin(ctx, code, MAY));
		expect(lost.reason).toBe('elsewhere');
		expect(lost.detail).toEqual({ slot: 'Cousin Joe' });
		const view = await reconcileExchange(ctx, EX, ORG);
		expect(view.slots).toEqual([
			{ slotId: SLOT.joe, joined: true },
			{ slotId: SLOT.may, joined: false },
			{ slotId: SLOT.ryan, joined: false }
		]);
		// The link still works for whoever it was meant for.
		expect((await redeemJoin(ctx, code, 'a/realmay')).slotId).toBe(SLOT.may);
	});

	it('when both of an account’s racing joins back out, it is told to try again, not "already joined"', async () => {
		const { world, ctx } = await openExchange();
		await reconcileExchange(ctx, EX, ORG);
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const rosterId = await ctx.ids.roster(EX);
		const joeLine = await ctx.ids.rosterSlot(EX, SLOT.joe);
		/** @param {string} description */
		const joeLineAs = (description) => ({
			type: 'item',
			id: joeLine,
			name: SLOT.joe,
			description,
			parentId: rosterId,
			childIds: [],
			referencesEntityId: null,
			value: { value: 0, target_value: 0, unit: '' },
			archived: false
		});
		const roster = () =>
			/** @type {any} */ (world.entities.get(rosterId)).elements;
		// May's other join lands just before this one…
		world.interleave(() =>
			roster().set(joeLine, joeLineAs(`Link: 1\nAccount: ${MAY}`))
		);
		// …and backs out just as this one backs out too.
		world.interleave(() => roster().set(joeLine, joeLineAs('Link: 1')));
		const lost = await refused(redeemJoin(ctx, code, MAY));
		expect(lost.reason).toBe('busy');
		expect(
			(await reconcileExchange(ctx, EX, ORG)).slots?.some((s) => s.joined)
		).toBe(false);
	});

	it('one account redeeming two links at once ends in at most one slot', async () => {
		const { ctx } = await openExchange();
		const a = await linkForSlot(ctx, EX, SLOT.may, ORG);
		const b = await linkForSlot(ctx, EX, SLOT.joe, ORG);
		await Promise.allSettled([
			redeemJoin(ctx, a.code, MAY),
			redeemJoin(ctx, b.code, MAY)
		]);
		const view = await reconcileExchange(ctx, EX, ORG);
		expect(view.slots?.filter((s) => s.joined).length).toBeLessThanOrEqual(1);
	});

	it('the Organizer can take a slot as themselves and stays owner', async () => {
		const { world, ctx } = await openExchange();
		expect(await bindSelf(ctx, EX, SLOT.ryan, ORG)).toEqual({
			exchangeId: EX,
			slotId: SLOT.ryan
		});
		expect(roleOn(world, ORG)).toBe('owner');
		expect((await reconcileExchange(ctx, EX, ORG)).mySlotId).toBe(SLOT.ryan);
		expect((await refused(bindSelf(ctx, EX, SLOT.joe, MAY))).reason).toBe(
			'not-organizer'
		);
	});

	it('refuses links and joins while the service is not admin (closed)', async () => {
		const { world, ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		world.setRole(EX, SERVICE_ACCOUNT_ID, 'viewer');
		expect((await refused(linkForSlot(ctx, EX, SLOT.joe, ORG))).reason).toBe(
			'closed'
		);
		expect((await refused(redeemJoin(ctx, code, MAY))).reason).toBe('closed');
		expect(roleOn(world, MAY)).toBeNull();
	});

	it('refuses a link to a slot the Organizer removed', async () => {
		const { world, ctx } = await openExchange();
		const { code } = await linkForSlot(ctx, EX, SLOT.may, ORG);
		/** @type {any} */ (world.entities.get(EX)).elements.get(
			SLOT.may
		).archived = true;
		expect((await refused(redeemJoin(ctx, code, MAY))).reason).toBe(
			'invalid-link'
		);
	});

	it('only members may reconcile', async () => {
		const { ctx } = await openExchange();
		expect(
			(await refused(reconcileExchange(ctx, EX, 'a/stranger'))).reason
		).toBe('not-member');
		expect(
			(await refused(reconcileExchange(ctx, 'l/NotSharedAAAAAAAAAAAA', ORG)))
				.reason
		).toBe('not-found');
	});
});
