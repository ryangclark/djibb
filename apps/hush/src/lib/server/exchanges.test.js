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
	PushRefusedError,
	SERVICE_ACCOUNT_ID,
	initListMutation
} from './djibb/gateway.js';
import { ids } from './ids.js';
import { formatJoinCode, parseJoinCode } from './joinCode.js';
import {
	formatExchangeSettings,
	parseExchangeSettings
} from '$lib/records/exchangeSettings.js';
import {
	Refusal,
	bindSelf,
	executePlan,
	linkForSlot,
	previewJoin,
	reconcileExchange,
	redeemJoin,
	seeClaims,
	shareList,
	signClaim
} from './exchanges.js';
import {
	OTHER_EXCHANGES_PER_CLAIMS,
	loadSnapshot
} from './reconcile/snapshot.js';
import { plan, planShare } from './reconcile/plan.js';
import { ExecuteError, execute } from './reconcile/execute.js';
import { planRepairs } from './reconcile/integrity.js';
import { repair } from './reconcile/repair.js';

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
		/** @param {string} id @param {{ maxPages?: number }} [opts] */
		readAudit: (id, opts) => {
			audits.push(id);
			return ctx.gateway.readAudit(id, opts);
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
 *
 * @param {{ tokens?: Record<string, string> }} [opts] Bearer token → account,
 *   for the owner proof.
 */
async function openExchange({ tokens = {} } = {}) {
	const world = createMemoryDjibb({ tokens });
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

describe('Bring a shared list; read the others’ lists (S5)', () => {
	const W = {
		ryan: 'l/RyanWishlistAAAAAAAAA',
		may: 'l/MayWishlistAAAAAAAAAA',
		joe: 'l/JoeWishlistAAAAAAAAAA',
		joe2: 'l/JoeSecondListAAAAAAA'
	};
	const OUTSIDER = 'a/outsider';
	const TOKENS = {
		'ryan-token': ORG,
		'may-token': MAY,
		'joe-token': JOE,
		'outsider-token': OUTSIDER
	};
	/** @type {Record<string, string>} */
	const TOKEN_OF = Object.fromEntries(
		Object.entries(TOKENS).map(([t, a]) => [a, t])
	);

	/**
	 * Three participants joined, each with their own Wishlist, and each
	 * Wishlist's owner has made the service `admin` on it (their client does
	 * that before linking).
	 */
	async function joinedThree() {
		const { world, ctx } = await openExchange({ tokens: TOKENS });
		await bindSelf(ctx, EX, SLOT.ryan, ORG);
		await redeemJoin(ctx, (await linkForSlot(ctx, EX, SLOT.may, ORG)).code, MAY);
		await redeemJoin(ctx, (await linkForSlot(ctx, EX, SLOT.joe, ORG)).code, JOE);
		for (const [who, list] of [
			[ORG, W.ryan],
			[MAY, W.may],
			[JOE, W.joe],
			[JOE, W.joe2]
		]) {
			await world.plant(who, list, 'Wishlist');
			world.setRole(list, SERVICE_ACCOUNT_ID, 'admin');
		}
		return { world, ctx };
	}

	/**
	 * The share call as the route makes it: the caller's own token proves
	 * their role, once.
	 *
	 * @param {import('./exchanges.js').ServiceContext} ctx
	 * @param {string} caller
	 * @param {string | null} wishlistId
	 */
	function share(ctx, caller, wishlistId) {
		/** @type {string[]} */
		const proved = [];
		const call = shareList(ctx, EX, caller, {
			wishlistId,
			proveList: (id) => {
				proved.push(id);
				return ctx.gateway.callerView(TOKEN_OF[caller], caller, id);
			}
		});
		return Object.assign(call, { proved });
	}

	/**
	 * A human's own role write, as their client sends it: logged in the
	 * list's audit with them as the author.
	 *
	 * @param {import('./djibb/memory.js').MemoryDjibb} world
	 * @param {string} by
	 * @param {string} list
	 * @param {string} target
	 * @param {string} role
	 */
	async function humanGrants(world, by, list, target, role) {
		const current =
			world.entities.get(list)?.rules.authorized_accounts[target]?.role ?? null;
		await world.gateway(by).apply(list, [
			{
				name: 'changeMemberRole',
				args: { listId: list, targetAccountId: target, role, expectedRole: current }
			}
		]);
	}

	/**
	 * A slot's roster line, read as the service.
	 *
	 * @param {import('./exchanges.js').ServiceContext} ctx
	 * @param {string} slot
	 */
	async function lineOf(ctx, slot) {
		const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: false });
		return s.rosterSlots.find((r) => r.slotId === slot);
	}

	/** Everyone shares their own Wishlist. */
	async function sharedThree() {
		const { world, ctx } = await joinedThree();
		await share(ctx, ORG, W.ryan);
		await share(ctx, MAY, W.may);
		await share(ctx, JOE, W.joe);
		return { world, ctx };
	}

	/** @param {import('./djibb/memory.js').MemoryDjibb} world @param {string} list @param {string} account */
	const roleOnList = (world, list, account) =>
		world.entities.get(list)?.rules.authorized_accounts[account]?.role ?? null;

	/** @param {import('./djibb/memory.js').MemoryDjibb} world @param {string} slot */
	const pointerOf = (world, slot) =>
		world.entities.get(EX)?.elements.get(slot)?.referencesEntityId ?? null;

	it('done: each of the three sees the other two’s Wishlists from the grid; an outsider gets nothing; a list you can’t edit is refused', async () => {
		const { world, ctx } = await joinedThree();

		expect(await share(ctx, ORG, W.ryan)).toEqual({
			exchangeId: EX,
			slotId: SLOT.ryan,
			listId: W.ryan,
			visible: true,
			waitingFor: null
		});
		await share(ctx, MAY, W.may);
		await share(ctx, JOE, W.joe);

		// The grid: each participant item points at its shared list, and
		// every participant can read the other two.
		const grid = await world.gateway(MAY).readEntity(EX);
		expect(
			Object.fromEntries(
				(grid?.items ?? []).map((i) => [i.name, i.referencesEntityId])
			)
		).toEqual({ Ryan: W.ryan, 'Aunt May': W.may, 'Cousin Joe': W.joe });
		for (const [who, own] of [
			[ORG, W.ryan],
			[MAY, W.may],
			[JOE, W.joe]
		]) {
			for (const list of [W.ryan, W.may, W.joe]) {
				const seen = await world.gateway(who).readEntity(list);
				expect(seen, `${who} reads ${list}`).not.toBeNull();
				if (list !== own) expect(roleOnList(world, list, who)).toBe('viewer');
			}
		}
		// The owners keep their own role; nobody gains more than viewer.
		expect(roleOnList(world, W.may, MAY)).toBe('owner');

		// An outsider gets nothing.
		for (const list of [W.ryan, W.may, W.joe]) {
			expect(await world.gateway(OUTSIDER).readEntity(list)).toBeNull();
			expect(roleOnList(world, list, OUTSIDER)).toBeNull();
		}
		expect((await refused(share(ctx, OUTSIDER, W.ryan))).reason).toBe(
			'not-member'
		);

		// Linking a list you can't edit (May can only view Joe's) is refused,
		// and the roster still says May brings her own.
		const attempt = share(ctx, MAY, W.joe);
		expect((await refused(attempt)).reason).toBe('cant-edit');
		expect(attempt.proved).toEqual([W.joe]);
		expect(pointerOf(world, SLOT.may)).toBe(W.may);
		expect((await reconcileExchange(ctx, EX, MAY)).myList).toEqual({
			id: W.may,
			visible: true,
			waitingFor: null
		});
	});

	it('an editor’s link is recorded but shares nothing, though the service is admin there for its owner', async () => {
		const { world, ctx } = await joinedThree();
		// Joe owns W.joe2 and shares it (the service is admin on it). May is
		// only an editor there (a parent and a child, say).
		world.setRole(W.joe2, MAY, 'editor');
		const ok = share(ctx, MAY, W.joe2);
		expect(await ok).toMatchObject({
			listId: W.joe2,
			visible: false,
			waitingFor: 'owner'
		});
		expect(ok.proved).toEqual([W.joe2]);
		expect(pointerOf(world, SLOT.may)).toBe(W.joe2);
		expect(roleOnList(world, W.joe2, ORG)).toBeNull();

		// Promoted by Joe: the next reconcile shares it.
		world.setRole(W.joe2, MAY, 'admin');
		await reconcileExchange(ctx, EX, ORG);
		expect(roleOnList(world, W.joe2, ORG)).toBe('viewer');
		expect((await reconcileExchange(ctx, EX, MAY)).myList).toMatchObject({
			visible: true
		});

		// Demoted again: the next reconcile stops and takes it back.
		world.setRole(W.joe2, MAY, 'editor');
		await reconcileExchange(ctx, EX, ORG);
		expect(roleOnList(world, W.joe2, ORG)).toBeNull();
		expect(roleOnList(world, W.joe2, JOE)).toBe('owner');

		// A list May can't read at all.
		expect((await refused(share(ctx, MAY, W.ryan))).reason).toBe('cant-edit');
	});

	it('refuses to link a Hush-managed entity: the Exchange, the roster, a Claims entity, or a list marked as one', async () => {
		const { world, ctx } = await joinedThree();
		// The Organizer can edit the Exchange List itself.
		expect((await refused(share(ctx, ORG, EX))).reason).toBe('not-shareable');
		// Anything the service owns (the roster, Claims) is refused even if
		// the caller could somehow edit it.
		const roster = await ctx.ids.roster(EX);
		world.setRole(roster, ORG, 'editor');
		expect((await refused(share(ctx, ORG, roster))).reason).toBe(
			'not-shareable'
		);
		// A list of the caller's own marked as another Exchange.
		const other = 'l/OtherExchangeAAAAAAA';
		await world.gateway(ORG).apply(other, [
			initListMutation(other, {
				name: 'Another exchange',
				description: 'Hush: exchange'
			})
		]);
		expect((await refused(share(ctx, ORG, other))).reason).toBe(
			'not-shareable'
		);
		expect(pointerOf(world, SLOT.ryan)).toBeNull();
	});

	it('records the binding but shows it to nobody while the service is not admin on the list', async () => {
		const { world, ctx } = await joinedThree();
		world.setRole(W.may, SERVICE_ACCOUNT_ID, null);
		expect(await share(ctx, MAY, W.may)).toMatchObject({
			listId: W.may,
			visible: false,
			waitingFor: 'service'
		});
		expect(roleOnList(world, W.may, ORG)).toBeNull();
		expect(pointerOf(world, SLOT.may)).toBe(W.may);
		// Once May's client makes the service admin, a reconcile shares it.
		world.setRole(W.may, SERVICE_ACCOUNT_ID, 'admin');
		await reconcileExchange(ctx, EX, ORG);
		expect(roleOnList(world, W.may, ORG)).toBe('viewer');
		expect(roleOnList(world, W.may, JOE)).toBe('viewer');
	});

	it('changing the list revokes viewer on the old one; stopping revokes it too; human grants are kept', async () => {
		const { world, ctx } = await sharedThree();
		// After the service shared W.joe, Joe made May an editor of it and
		// granted Ryan viewer again himself.
		world.setRole(W.joe, MAY, 'editor');
		await humanGrants(world, JOE, W.joe, ORG, 'viewer');

		await share(ctx, JOE, W.joe2);
		expect(pointerOf(world, SLOT.joe)).toBe(W.joe2);
		expect(roleOnList(world, W.joe, ORG)).toBe('viewer');
		expect(roleOnList(world, W.joe, MAY)).toBe('editor');
		expect(roleOnList(world, W.joe2, ORG)).toBe('viewer');
		expect(roleOnList(world, W.joe2, MAY)).toBe('viewer');
		// The old list is a tombstone until a reconcile reads it clean.
		expect((await lineOf(ctx, SLOT.joe))?.unshared).toEqual([W.joe]);
		await reconcileExchange(ctx, EX, ORG);
		expect((await lineOf(ctx, SLOT.joe))?.unshared).toEqual([]);

		expect(await share(ctx, JOE, null)).toEqual({
			exchangeId: EX,
			slotId: SLOT.joe,
			listId: null,
			visible: false,
			waitingFor: null
		});
		expect(pointerOf(world, SLOT.joe)).toBeNull();
		expect(roleOnList(world, W.joe2, ORG)).toBeNull();
		expect(roleOnList(world, W.joe2, MAY)).toBeNull();
		expect(roleOnList(world, W.joe2, JOE)).toBe('owner');
		// Stopping proves nothing: there is no list to prove.
		expect(share(ctx, JOE, null).proved).toEqual([]);
	});

	it('a reconcile racing "Stop sharing" re-grants from its stale snapshot; the tombstone makes the next reconcile take it back', async () => {
		const { world, ctx } = await sharedThree();
		// Ryan's reconcile reads the roster while it still says W.joe…
		const stale = await loadSnapshot(ctx.gateway, EX, ctx.ids);
		// …Joe stops sharing, which revokes…
		await share(ctx, JOE, null);
		expect(roleOnList(world, W.joe, MAY)).toBeNull();
		// …then Ryan's reconcile lands its stale grants.
		await execute(ctx.gateway, plan(stale, new Date()));
		expect(roleOnList(world, W.joe, MAY)).toBe('viewer');

		await reconcileExchange(ctx, EX, ORG);
		expect(roleOnList(world, W.joe, MAY)).toBeNull();
		expect(roleOnList(world, W.joe, ORG)).toBeNull();
		// Still owed until a reconcile reads it clean; then written off.
		expect((await lineOf(ctx, SLOT.joe))?.unshared).toEqual([W.joe]);
		await reconcileExchange(ctx, EX, ORG);
		expect((await lineOf(ctx, SLOT.joe))?.unshared).toEqual([]);
	});

	it('a stale plan’s grant that lands after the write-off is skipped: its premise is re-read first', async () => {
		const { world, ctx } = await sharedThree();
		// A reconcile reads the roster while it still says W.joe…
		const stale = await loadSnapshot(ctx.gateway, EX, ctx.ids);
		// …Joe stops sharing, and later reconciles revoke and write it off…
		await share(ctx, JOE, null);
		await reconcileExchange(ctx, EX, ORG);
		await reconcileExchange(ctx, EX, ORG);
		expect((await lineOf(ctx, SLOT.joe))?.unshared).toEqual([]);
		// …then the stale reconcile's steps run, through the service's executor.
		const done = await executePlan(ctx, EX, plan(stale, new Date()));
		expect(roleOnList(world, W.joe, MAY)).toBeNull();
		expect(roleOnList(world, W.joe, ORG)).toBeNull();
		expect(
			done
				.filter((d) => d.step.type === 'ensureRole' && d.step.entityId === W.joe)
				.map((d) => d.outcome)
		).toEqual(['superseded', 'superseded']);
		// Grants whose premise still holds go through.
		expect(roleOnList(world, W.may, ORG)).toBe('viewer');
	});

	it('a stale plan can’t grant a giver whose slot was removed', async () => {
		const { world, ctx } = await sharedThree();
		world.setRole(W.may, JOE, null);
		const stale = await loadSnapshot(ctx.gateway, EX, ctx.ids);
		/** @type {any} */ (world.entities.get(EX)).elements.get(SLOT.joe).archived = true;
		await executePlan(ctx, EX, plan(stale, new Date()));
		expect(roleOnList(world, W.may, JOE)).toBeNull();
	});

	it('a share call that dies after its roster write is finished by the next reconcile', async () => {
		const { world, ctx } = await sharedThree();
		// Only the roster write lands; the call never gets to revoke.
		const s = await loadSnapshot(ctx.gateway, EX, ctx.ids);
		const planned = planShare(s, SLOT.joe, null);
		if (!planned.ok) throw new Error('expected a plan');
		await execute(ctx.gateway, planned.steps);
		expect(roleOnList(world, W.joe, MAY)).toBe('viewer');

		await reconcileExchange(ctx, EX, MAY);
		expect(roleOnList(world, W.joe, MAY)).toBeNull();
		expect(roleOnList(world, W.joe, ORG)).toBeNull();
	});

	it('stopping works on a closed Exchange, and still revokes; linking there is refused', async () => {
		const { world, ctx } = await sharedThree();
		world.setRole(EX, SERVICE_ACCOUNT_ID, 'viewer');
		expect((await refused(share(ctx, JOE, W.joe2))).reason).toBe('closed');
		await share(ctx, JOE, null);
		expect(roleOnList(world, W.joe, ORG)).toBeNull();
		expect(roleOnList(world, W.joe, MAY)).toBeNull();
		// Closing itself revokes nothing yet (S18).
		expect(roleOnList(world, W.may, ORG)).toBe('viewer');
	});

	it('a removed slot loses viewer on the others’ lists, and its own list stops being shared, once', async () => {
		const { world, ctx } = await sharedThree();
		/** @type {any} */ (world.entities.get(EX)).elements.get(
			SLOT.joe
		).archived = true;
		await reconcileExchange(ctx, EX, ORG);
		expect(roleOnList(world, W.ryan, JOE)).toBeNull();
		expect(roleOnList(world, W.may, JOE)).toBeNull();
		expect(roleOnList(world, W.joe, ORG)).toBeNull();
		expect(roleOnList(world, W.joe, MAY)).toBeNull();
		// The rest are untouched.
		expect(roleOnList(world, W.ryan, MAY)).toBe('viewer');
		expect(roleOnList(world, W.may, ORG)).toBe('viewer');

		// The next reconcile reads it clean and marks the line; after that
		// the line costs nothing.
		await reconcileExchange(ctx, EX, ORG);
		expect((await lineOf(ctx, SLOT.joe))?.revoked).toBe(true);
		const before = world.pushes.length;
		await reconcileExchange(ctx, EX, ORG);
		expect(
			world.pushes
				.slice(before)
				.filter((p) => p.names.includes('removeMember'))
		).toEqual([]);
	});

	it('a joiner can read the lists already shared as soon as they join', async () => {
		const { world, ctx } = await openExchange({ tokens: TOKENS });
		await bindSelf(ctx, EX, SLOT.ryan, ORG);
		await world.plant(ORG, W.ryan, 'Wishlist');
		world.setRole(W.ryan, SERVICE_ACCOUNT_ID, 'admin');
		await share(ctx, ORG, W.ryan);
		await redeemJoin(ctx, (await linkForSlot(ctx, EX, SLOT.may, ORG)).code, MAY);
		expect(roleOnList(world, W.ryan, MAY)).toBe('viewer');
	});

	it('refuses an Organizer who has no place in the Exchange, and a closed Exchange', async () => {
		const { world, ctx } = await openExchange({ tokens: TOKENS });
		await world.plant(ORG, W.ryan, 'Wishlist');
		expect((await refused(share(ctx, ORG, W.ryan))).reason).toBe('not-joined');
		await bindSelf(ctx, EX, SLOT.ryan, ORG);
		world.setRole(EX, SERVICE_ACCOUNT_ID, 'viewer');
		expect((await refused(share(ctx, ORG, W.ryan))).reason).toBe('closed');
	});

	describe('Hidden claims (S6)', () => {
		/** Claims(W)'s id. @param {string} w */
		const claimsOf = (w) => ids(ring).claims(w);

		/** @param {import('./djibb/memory.js').MemoryDjibb} world @param {string} id @param {string} account */
		const roleOnClaims = (world, id, account) =>
			world.entities.get(id)?.rules.authorized_accounts[account]?.role ?? null;

		/**
		 * A giver's claim, as their client writes it: one `createListItem`
		 * into the Claims section, with the whole description at creation.
		 *
		 * @param {import('./djibb/memory.js').MemoryDjibb} world
		 * @param {string} giver
		 * @param {string} w
		 * @param {{ id: string, itemId: string, note?: string, count?: number }} claim
		 */
		async function claim(world, giver, w, { id, itemId, note = '', count = 1 }) {
			const claimsId = await claimsOf(w);
			const entity = await world.gateway(giver).readEntity(claimsId);
			const section = entity?.groups.find((g) => g.name === 'Claims');
			if (!section) throw new Error(`${giver} can't see the Claims section`);
			await world.gateway(giver).apply(claimsId, [
				{
					name: 'createListItem',
					args: {
						item: {
							type: 'item',
							id,
							name: itemId,
							description: `${note}\n\nExchange: ${EX}\nSign: now\nItem: Scarf`,
							parent_element_ref: section.id,
							references_entity_id: w,
							value: { value: count, target_value: 1, unit: '' },
							time_created: '2026-12-06T00:00:00.000Z',
							time_updated: '2026-12-06T00:00:00.000Z',
							time_deleted: null,
							version: 0
						}
					}
				}
			]);
		}

		it('done: B claims on A’s list with a note; C sees it; A can’t read Claims(W) and is never handed its id; C can’t rename B’s claim', async () => {
			const { world, ctx } = await sharedThree();
			// A = Ryan (the list), B = Aunt May (claims), C = Cousin Joe.
			const claimsA = await claimsOf(W.ryan);

			// Each giver is told the Claims of every other list; A never his own.
			const forMay = await reconcileExchange(ctx, EX, MAY);
			expect(forMay.visible.claims[W.ryan]).toEqual({
				claimsId: claimsA,
				wishlistId: W.ryan
			});
			expect(Object.keys(forMay.visible.claims).sort()).toEqual(
				[W.joe, W.ryan].sort()
			);
			const forRyan = await reconcileExchange(ctx, EX, ORG);
			expect(forRyan.visible.claims[W.ryan]).toBeUndefined();
			expect(JSON.stringify(forRyan)).not.toContain(claimsA);

			// Claims(W.ryan): the service owns it, May and Joe are checkers,
			// Ryan has no role, and the floor is restricted.
			const rules = world.entities.get(claimsA)?.rules;
			expect(rules?.authorized_accounts).toEqual({
				[SERVICE_ACCOUNT_ID]: { role: 'owner' },
				[MAY]: { role: 'checker' },
				[JOE]: { role: 'checker' }
			});
			expect(rules?.default_role).toBe('restricted');
			expect(
				(await world.gateway(SERVICE_ACCOUNT_ID).readEntity(claimsA))?.groups.map(
					(g) => g.name
				)
			).toEqual(['Claims', 'Suggestions']);

			// B claims with a note.
			await claim(world, MAY, W.ryan, {
				id: 'i/MayClaimAAAAAAAAAAAA',
				itemId: 'i/RyanScarfAAAAAAAAAAA',
				note: 'The blue one'
			});

			// C sees it (and so can show the item as Taken).
			const seen = await world.gateway(JOE).readEntity(claimsA);
			expect(seen?.items).toEqual([
				expect.objectContaining({
					id: 'i/MayClaimAAAAAAAAAAAA',
					name: 'i/RyanScarfAAAAAAAAAAA',
					value: expect.objectContaining({ value: 1 })
				})
			]);
			expect(seen?.items[0].description).toContain('The blue one');

			// A reads nothing: below the floor, the entity doesn't exist for him.
			expect(await world.gateway(ORG).readEntity(claimsA)).toBeNull();
			// Nor can he write there.
			await expect(
				claim(world, ORG, W.ryan, { id: 'i/RyanPeekAAAAAAAAAAA', itemId: 'x' })
			).rejects.toThrow();

			// C's rename of B's claim is refused by djibb (checker < editor)…
			const rename = world.gateway(JOE).apply(claimsA, [
				{
					name: 'setItemFields',
					args: { id: 'i/MayClaimAAAAAAAAAAAA', fields: { name: 'mine now' } }
				}
			]);
			await expect(rename).rejects.toBeInstanceOf(PushRefusedError);
			// …and so is archiving it.
			await expect(
				world.gateway(JOE).apply(claimsA, [
					{ name: 'archiveListItem', args: { id: 'i/MayClaimAAAAAAAAAAAA' } }
				])
			).rejects.toBeInstanceOf(PushRefusedError);
			const after = await world.gateway(JOE).readEntity(claimsA);
			expect(after?.items[0]).toMatchObject({
				name: 'i/RyanScarfAAAAAAAAAAA',
				description: expect.stringContaining('The blue one')
			});
		});

		it('a reconcile that creates Claims(W) hands its id out in the same answer', async () => {
			const { world, ctx } = await sharedThree();
			const claimsA = await claimsOf(W.ryan);
			world.entities.delete(claimsA);
			const forMay = await reconcileExchange(ctx, EX, MAY);
			expect(forMay.visible.claims[W.ryan]?.claimsId).toBe(claimsA);
			expect(roleOnClaims(world, claimsA, MAY)).toBe('checker');
			expect(roleOnClaims(world, claimsA, ORG)).toBeNull();
		});

		it('a joiner is a checker on the Claims already there as soon as they join; never on their own', async () => {
			const { world, ctx } = await openExchange({ tokens: TOKENS });
			await bindSelf(ctx, EX, SLOT.ryan, ORG);
			await world.plant(ORG, W.ryan, 'Wishlist');
			world.setRole(W.ryan, SERVICE_ACCOUNT_ID, 'admin');
			await share(ctx, ORG, W.ryan);
			await redeemJoin(ctx, (await linkForSlot(ctx, EX, SLOT.may, ORG)).code, MAY);
			expect(roleOnClaims(world, await claimsOf(W.ryan), MAY)).toBe('checker');
			expect(roleOnClaims(world, await claimsOf(W.ryan), ORG)).toBeNull();
		});

		it('a giver who links a W someone else brings is taken out of Claims(W) by their own share call', async () => {
			const { world, ctx } = await sharedThree();
			// Joe can edit May's Wishlist (they're a couple) and brings it too.
			world.setRole(W.may, JOE, 'editor');
			expect(roleOnClaims(world, await claimsOf(W.may), JOE)).toBe('checker');
			await share(ctx, JOE, W.may);
			expect(roleOnClaims(world, await claimsOf(W.may), JOE)).toBeNull();
			// And the reconcile doesn't hand the id back to him.
			expect(
				(await reconcileExchange(ctx, EX, JOE)).visible.claims[W.may]
			).toBeUndefined();
			expect(roleOnClaims(world, await claimsOf(W.may), JOE)).toBeNull();
		});

		it('a stale plan’s Claims grant to someone who has since become W’s giftee is skipped: its premise is re-read first', async () => {
			const { world, ctx } = await sharedThree();
			const claimsMay = await claimsOf(W.may);
			// Ryan isn't on Claims(W.may) yet when a reconcile reads…
			world.setRole(claimsMay, ORG, null);
			const stale = await loadSnapshot(ctx.gateway, EX, ctx.ids);
			// …then Ryan links May's list as his own (he can edit it).
			world.setRole(W.may, ORG, 'editor');
			await share(ctx, ORG, W.may);
			const done = await executePlan(ctx, EX, plan(stale, new Date()));
			expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
			expect(
				done
					.filter(
						(d) =>
							d.step.type === 'ensureRole' &&
							d.step.entityId === claimsMay &&
							d.step.accountId === ORG
					)
					.map((d) => d.outcome)
			).toEqual(['superseded']);
		});

		it('a Claims grant that lands just as its account becomes W’s giftee is taken straight back', async () => {
			const { world, ctx } = await sharedThree();
			const claimsMay = await claimsOf(W.may);
			world.setRole(claimsMay, ORG, null);
			// The premise reads Ryan as a giver; just before the grant lands,
			// his roster line comes to bring W.may (his share call's write).
			const lineId = await ids(ring).rosterSlot(EX, SLOT.ryan);
			const roster = world.entities.get(await ids(ring).roster(EX));
			world.interleave(() => {
				const line = /** @type {any} */ (roster?.elements.get(lineId));
				line.description = line.description.replace(W.ryan, W.may);
			});
			const done = await executePlan(ctx, EX, [
				{
					type: 'ensureRole',
					entityId: claimsMay,
					accountId: ORG,
					role: 'checker',
					mode: 'exact',
					grant: 'claims',
					wishlistId: W.may
				}
			]);
			expect(done.map((d) => [d.step.type, d.outcome])).toEqual([
				['ensureRole', 'changed'],
				['ensureAbsent', 'changed']
			]);
			expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
		});

		it('Claims follow W’s sharing: none while the list waits for the service, then givers once it is shared', async () => {
			const { world, ctx } = await joinedThree();
			world.setRole(W.may, SERVICE_ACCOUNT_ID, null);
			expect(await share(ctx, MAY, W.may)).toMatchObject({
				visible: false,
				waitingFor: 'service'
			});
			const claimsMay = await claimsOf(W.may);
			// Made at once, recording who it's for (GH #204), but nobody's on it.
			expect(world.entities.get(claimsMay)?.description).toBe(
				`Hush claims for: ${W.may}\nGiftee: ${MAY}`
			);
			expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
			expect((await reconcileExchange(ctx, EX, ORG)).visible.claims[W.may]).toBeUndefined();

			world.setRole(W.may, SERVICE_ACCOUNT_ID, 'admin');
			await share(ctx, MAY, W.may);
			expect(roleOnClaims(world, claimsMay, ORG)).toBe('checker');
			expect(roleOnClaims(world, claimsMay, JOE)).toBe('checker');
			expect(roleOnClaims(world, claimsMay, MAY)).toBeNull();
		});

		it('an editor’s link gives nobody Claims(W); a linker demoted below admin loses them for the others at the next reconcile', async () => {
			const { world, ctx } = await joinedThree();
			// Joe owns W.joe2 (service admin there) and makes May an editor.
			world.setRole(W.joe2, MAY, 'editor');
			await share(ctx, MAY, W.joe2);
			const claimsJoe2 = await claimsOf(W.joe2);
			expect(roleOnClaims(world, claimsJoe2, ORG)).toBeNull();
			expect(roleOnClaims(world, claimsJoe2, JOE)).toBeNull();

			// Promoted to admin: shared, so Claims(W.joe2) and its givers.
			world.setRole(W.joe2, MAY, 'admin');
			await reconcileExchange(ctx, EX, ORG);
			expect(roleOnClaims(world, claimsJoe2, ORG)).toBe('checker');
			// Joe owns W.joe2: its keeper stays out unless he opts in (GH #204).
			expect(roleOnClaims(world, claimsJoe2, JOE)).toBeNull();

			// Demoted again: viewer on the list and checker on its Claims go.
			world.setRole(W.joe2, MAY, 'editor');
			await reconcileExchange(ctx, EX, ORG);
			expect(roleOnList(world, W.joe2, ORG)).toBeNull();
			expect(roleOnClaims(world, claimsJoe2, ORG)).toBeNull();
			expect(roleOnClaims(world, claimsJoe2, JOE)).toBeNull();
			expect((await reconcileExchange(ctx, EX, ORG)).visible.claims[W.joe2]).toBeUndefined();
		});

		it('one of a couple who stops sharing stays out of the Claims for good, even after the tombstone is gone (GH #205)', async () => {
			const { world, ctx } = await sharedThree();
			// Joe brings May's list too (they're a couple), then stops.
			world.setRole(W.may, JOE, 'admin');
			await share(ctx, JOE, W.may);
			await share(ctx, JOE, null);
			for (let i = 0; i < 3; i++) await reconcileExchange(ctx, EX, ORG);
			const line = await lineOf(ctx, SLOT.joe);
			expect(line?.unshared).toEqual([]);
			expect(line?.brought).toEqual(expect.arrayContaining([W.joe, W.may]));
			expect(roleOnClaims(world, await claimsOf(W.may), JOE)).toBeNull();
			expect((await reconcileExchange(ctx, EX, JOE)).visible.claims[W.may]).toBeUndefined();
		});

		it('a Claims grant still gets its second check when a later step of the run fails, and the failure still goes up', async () => {
			const { world, ctx } = await sharedThree();
			const claimsMay = await claimsOf(W.may);
			world.setRole(claimsMay, ORG, null);
			const lineId = await ids(ring).rosterSlot(EX, SLOT.ryan);
			const roster = world.entities.get(await ids(ring).roster(EX));
			world.interleave(() => {
				const line = /** @type {any} */ (roster?.elements.get(lineId));
				line.description = line.description.replace(W.ryan, W.may);
			});
			const err = await executePlan(ctx, EX, [
				{
					type: 'ensureRole',
					entityId: claimsMay,
					accountId: ORG,
					role: 'checker',
					mode: 'exact',
					grant: 'claims',
					wishlistId: W.may
				},
				{ type: 'ensureArchived', entityId: 'l/NoSuchEntityAAAAAAAA', itemId: 'i/x' }
			]).catch((e) => e);
			expect(err).toBeInstanceOf(ExecuteError);
			expect(err.failure.code).toBe('missing');
			expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
		});

		it('if the second check can’t read, the grant is taken back anyway', async () => {
			const { world, ctx } = await sharedThree();
			const claimsMay = await claimsOf(W.may);
			world.setRole(claimsMay, ORG, null);
			let reads = 0;
			const flaky = {
				...ctx,
				gateway: {
					...ctx.gateway,
					/** @param {string} id */
					readEntity: (id) => {
						// The Exchange's first read is the premise; its second
						// is the check after the write: that one fails.
						if (id === EX && ++reads === 2) {
							return Promise.reject(new GatewayError('transport', 'down'));
						}
						return ctx.gateway.readEntity(id);
					}
				}
			};
			const errors = [];
			const log = console.error;
			console.error = (...args) => errors.push(args);
			try {
				await executePlan(flaky, EX, [
					{
						type: 'ensureRole',
						entityId: claimsMay,
						accountId: ORG,
						role: 'checker',
						mode: 'exact',
						grant: 'claims',
						wishlistId: W.may
					}
				]);
			} finally {
				console.error = log;
			}
			expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
			expect(errors.length).toBeGreaterThan(0);
		});

		describe('owners and admins of W (GH #204)', () => {
			/**
			 * The opt-in call as the route makes it: the caller's own token
			 * proves their role on W, once.
			 *
			 * @param {import('./exchanges.js').ServiceContext} ctx
			 * @param {string} caller
			 * @param {string} wishlistId
			 * @param {boolean} on
			 */
			function see(ctx, caller, wishlistId, on) {
				/** @type {string[]} */
				const proved = [];
				const call = seeClaims(ctx, EX, caller, {
					wishlistId,
					on,
					proveList: (id) => {
						proved.push(id);
						return ctx.gateway.callerView(TOKEN_OF[caller], caller, id);
					}
				});
				return Object.assign(call, { proved });
			}

			/** May shares her list; Ryan co-admins it (a parent, say). */
			async function parentOfMay() {
				const { world, ctx } = await joinedThree();
				world.setRole(W.may, ORG, 'admin');
				await share(ctx, MAY, W.may);
				return { world, ctx, claimsMay: await claimsOf(W.may) };
			}

			it('keeps an admin of W who gives here out of Claims(W) by default, and doesn’t hand them its id', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
				expect(roleOnClaims(world, claimsMay, JOE)).toBe('checker');
				const view = await reconcileExchange(ctx, EX, ORG);
				expect(view.visible.claims[W.may]).toBeUndefined();
				expect(view.seesClaims).toEqual([]);
			});

			it('opting in records it on their line, proves their role with their own token, and grants checker', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				const call = see(ctx, ORG, W.may, true);
				expect(await call).toEqual({ exchangeId: EX, wishlistId: W.may, seesClaims: true });
				expect(call.proved).toEqual([W.may]);
				expect((await lineOf(ctx, SLOT.ryan))?.seesClaims).toEqual([W.may]);
				expect(roleOnClaims(world, claimsMay, ORG)).toBe('checker');
				const view = await reconcileExchange(ctx, EX, ORG);
				expect(view.visible.claims[W.may]?.claimsId).toBe(claimsMay);
				expect(view.seesClaims).toEqual([W.may]);
			});

			it('opting out takes the role back', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				await see(ctx, ORG, W.may, true);
				const off = see(ctx, ORG, W.may, false);
				expect(await off).toEqual({ exchangeId: EX, wishlistId: W.may, seesClaims: false });
				// Turning it off proves nothing: there's nothing to prove.
				expect(off.proved).toEqual([]);
				expect((await lineOf(ctx, SLOT.ryan))?.seesClaims).toEqual([]);
				expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
			});

			it('refuses the person who brought W, even as its owner, and anyone who brought it before', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				const call = see(ctx, MAY, W.may, true);
				expect((await refused(call)).reason).toBe('giftee');
				expect(call.proved).toEqual([]);
				expect(roleOnClaims(world, claimsMay, MAY)).toBeNull();

				// Joe co-brings May's list, then stops: still refused.
				world.setRole(W.may, JOE, 'admin');
				await share(ctx, JOE, W.may);
				await share(ctx, JOE, null);
				expect((await refused(see(ctx, JOE, W.may, true))).reason).toBe('giftee');
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
			});

			it('refuses someone who doesn’t keep W (an ordinary giver), a W nobody brings here, a closed Exchange, and an outsider', async () => {
				const { world, ctx } = await parentOfMay();
				expect((await refused(see(ctx, JOE, W.may, true))).reason).toBe('not-keeper');
				expect((await refused(see(ctx, ORG, W.joe2, true))).reason).toBe('not-linked');
				expect((await refused(see(ctx, OUTSIDER, W.may, true))).reason).toBe('not-member');
				world.setRole(EX, SERVICE_ACCOUNT_ID, 'viewer');
				expect((await refused(see(ctx, ORG, W.may, true))).reason).toBe('closed');
			});

			it('a giver promoted to admin on W loses checker at the next reconcile', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				expect(roleOnClaims(world, claimsMay, JOE)).toBe('checker');
				world.setRole(W.may, JOE, 'admin');
				await reconcileExchange(ctx, EX, ORG);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
				expect((await reconcileExchange(ctx, EX, JOE)).visible.claims[W.may]).toBeUndefined();
			});

			it('a W the service can no longer read grants nothing, and this Exchange’s givers give theirs back', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				world.setRole(W.may, SERVICE_ACCOUNT_ID, null);
				await reconcileExchange(ctx, EX, ORG);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
				expect(roleOnClaims(world, claimsMay, ORG)).toBeNull();
			});

			/**
			 * A second Exchange where Joe organizes and brings May's list (he
			 * co-admins it): there he is its giftee.
			 *
			 * @param {import('./djibb/memory.js').MemoryDjibb} world
			 * @param {import('./exchanges.js').ServiceContext} ctx
			 */
			async function joeBringsItElsewhere(world, ctx) {
				const EX2 = 'l/SecondExchangeAAAAAAA';
				const slot = 'i/SlotJoeElsewhereAAAA';
				const at = '2026-12-06T00:00:00.000Z';
				await world.gateway(JOE).apply(EX2, [
					initListMutation(EX2, {
						name: 'Joe’s birthday',
						description: formatExchangeSettings({
							notes: '',
							date: '2027-05-01',
							timeZone: null,
							mode: 'open',
							signing: 'now',
							organizer: 'Joe',
							extra: []
						})
					}),
					{
						name: 'createListItem',
						args: {
							item: {
								type: 'item',
								id: slot,
								name: 'Joe',
								description: '',
								parent_element_ref: EX2,
								references_entity_id: null,
								value: { value: 0, target_value: 1, max_value: 1, unit: '' },
								time_created: at,
								time_updated: at,
								time_deleted: null,
								version: 0
							}
						}
					}
				]);
				world.setRole(EX2, SERVICE_ACCOUNT_ID, 'admin');
				await bindSelf(ctx, EX2, slot, JOE);
				world.setRole(W.may, JOE, 'admin');
				await shareList(ctx, EX2, JOE, {
					wishlistId: W.may,
					proveList: (id) => ctx.gateway.callerView(TOKEN_OF[JOE], JOE, id)
				});
				return EX2;
			}

			it('a giftee in another Exchange is recorded on Claims(W), loses checker here, and can’t opt in here', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				expect(roleOnClaims(world, claimsMay, JOE)).toBe('checker');
				await joeBringsItElsewhere(world, ctx);
				expect(world.entities.get(claimsMay)?.description).toBe(
					`Hush claims for: ${W.may}\nGiftee: ${MAY}\nGiftee: ${JOE}`
				);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
				// Here, Joe admins W.may and gives: he's still refused.
				const call = see(ctx, JOE, W.may, true);
				expect((await refused(call)).reason).toBe('giftee');
				expect(call.proved).toEqual([]);
				const view = await reconcileExchange(ctx, EX, JOE);
				expect(view.visible.claims[W.may]).toBeUndefined();
				expect(view.giftOf).toContain(W.may);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
			});

			it('a grant that lands just as another Exchange records its account as a giftee is taken straight back', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				world.setRole(claimsMay, JOE, null);
				world.interleave(() => {
					const e = /** @type {any} */ (world.entities.get(claimsMay));
					e.description = `${e.description}\nGiftee: ${JOE}`;
				});
				await executePlan(ctx, EX, [
					{
						type: 'ensureRole',
						entityId: claimsMay,
						accountId: JOE,
						role: 'checker',
						mode: 'exact',
						grant: 'claims',
						wishlistId: W.may
					}
				]);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
			});

			it('a Claims grant whose premise can’t read Claims(W) is skipped: unreadable is not an empty giftee record', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				world.setRole(claimsMay, JOE, null);
				let first = true;
				const blind = {
					...ctx,
					gateway: {
						...ctx.gateway,
						/** @param {string} id */
						readEntity: (id) => {
							if (id === claimsMay && first) {
								first = false;
								return Promise.resolve(null);
							}
							return ctx.gateway.readEntity(id);
						}
					}
				};
				const done = await executePlan(blind, EX, [
					{
						type: 'ensureRole',
						entityId: claimsMay,
						accountId: JOE,
						role: 'checker',
						mode: 'exact',
						grant: 'claims',
						wishlistId: W.may
					}
				]);
				expect(done.map((d) => d.outcome)).toEqual(['superseded']);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
			});

			it('a record that lands after another Exchange’s grant sweeps the role away', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				expect(roleOnClaims(world, claimsMay, JOE)).toBe('checker');
				const done = await executePlan(ctx, EX, [
					{ type: 'ensureGiftees', entityId: claimsMay, wishlistId: W.may, accounts: [JOE] }
				]);
				expect(done.map((d) => [d.step.type, d.outcome])).toEqual([
					['ensureGiftees', 'changed'],
					['ensureAbsent', 'changed']
				]);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
			});

			it('refuses to opt in where claims are off for the list, and says why', async () => {
				const { world, ctx } = await parentOfMay();
				/** @type {any} */ (world.entities.get(W.may)).workspaceId = 'w/FamilyAAAAAAAAAAAAAA';
				const err = await refused(see(ctx, ORG, W.may, true));
				expect(err.reason).toBe('claims-off');
				expect(err.detail).toEqual({ why: 'workspace' });
				expect((await lineOf(ctx, SLOT.ryan))?.seesClaims ?? []).toEqual([]);
			});

			it('a W filed under a Workspace fails closed', async () => {
				const { world, ctx, claimsMay } = await parentOfMay();
				/** @type {any} */ (world.entities.get(W.may)).workspaceId = 'w/FamilyAAAAAAAAAAAAAA';
				await reconcileExchange(ctx, EX, ORG);
				expect(roleOnClaims(world, claimsMay, JOE)).toBeNull();
				// And everyone here is told claims are off for it, and why.
				expect((await reconcileExchange(ctx, EX, JOE)).claimsOff).toEqual({
					[W.may]: 'workspace'
				});
			});

			it('refuses to link a list filed under a Workspace (in-workspace)', async () => {
				const { world, ctx } = await joinedThree();
				/** @type {any} */ (world.entities.get(W.may)).workspaceId = 'w/FamilyAAAAAAAAAAAAAA';
				expect((await refused(share(ctx, MAY, W.may))).reason).toBe('in-workspace');
				expect((await lineOf(ctx, SLOT.may))?.wishlistId ?? null).toBeNull();
			});
		});

		it('refuses an unknown or mis-tagged grant kind as a guard, never as a quiet skip', async () => {
			const { ctx } = await sharedThree();
			const base = {
				type: /** @type {const} */ ('ensureRole'),
				accountId: MAY,
				mode: /** @type {const} */ ('atLeast')
			};
			for (const step of [
				{ ...base, entityId: EX, role: 'viewer', grant: 'mystery' },
				{ ...base, entityId: W.ryan, role: 'viewer', grant: 'exchange' },
				{ ...base, entityId: W.ryan, role: 'editor', grant: 'shared-list' }
			]) {
				const err = await executePlan(ctx, EX, [/** @type {any} */ (step)]).catch(
					(e) => e
				);
				expect(err).toBeInstanceOf(ExecuteError);
				expect(err.failure.code).toBe('guard');
			}
		});

		it('stopping sharing takes checker on that W’s Claims back from everyone', async () => {
			const { world, ctx } = await sharedThree();
			const claimsJoe = await claimsOf(W.joe);
			await share(ctx, JOE, null);
			expect(roleOnClaims(world, claimsJoe, ORG)).toBeNull();
			expect(roleOnClaims(world, claimsJoe, MAY)).toBeNull();
			await reconcileExchange(ctx, EX, ORG);
			await reconcileExchange(ctx, EX, ORG);
			expect((await lineOf(ctx, SLOT.joe))?.unshared).toEqual([]);
		});

		it('a removed slot loses checker on the others’ Claims, and its own W’s Claims stop being reachable', async () => {
			const { world, ctx } = await sharedThree();
			/** @type {any} */ (world.entities.get(EX)).elements.get(
				SLOT.joe
			).archived = true;
			await reconcileExchange(ctx, EX, ORG);
			expect(roleOnClaims(world, await claimsOf(W.ryan), JOE)).toBeNull();
			expect(roleOnClaims(world, await claimsOf(W.may), JOE)).toBeNull();
			expect(roleOnClaims(world, await claimsOf(W.joe), ORG)).toBeNull();
			expect(roleOnClaims(world, await claimsOf(W.joe), MAY)).toBeNull();
			expect(roleOnClaims(world, await claimsOf(W.ryan), MAY)).toBe('checker');
			// Joe is handed nothing any more; nor is anyone handed his W's.
			expect((await reconcileExchange(ctx, EX, MAY)).visible.claims[W.joe]).toBeUndefined();
			await reconcileExchange(ctx, EX, ORG);
			expect((await lineOf(ctx, SLOT.joe))?.revoked).toBe(true);
		});
	});

	describe('Integrity, named claims and mine (S7)', () => {
		// A = Ryan (the list), B = Aunt May, C = Cousin Joe: both givers.
		const ROW_B = 'i/MayClaimAAAAAAAAAAAA';
		const ROW_B2 = 'i/MaySecondClaimAAAAAA';
		const ROW_C = 'i/JoeClaimAAAAAAAAAAAA';
		const SCARF = 'i/RyanScarfAAAAAAAAAAA';

		/** @param {import('./djibb/memory.js').MemoryDjibb} world @param {string} id @param {string} account */
		const roleOnClaims = (world, id, account) =>
			world.entities.get(id)?.rules.authorized_accounts[account]?.role ?? null;

		/** @param {'now' | 'on the day' | 'never'} sign @param {string} [extra] */
		const text = (sign, extra = '') =>
			`A note\n\nExchange: ${EX}\nSign: ${sign}\nItem: Scarf${extra}`;

		/**
		 * A row as a giver's client (or a raw push) writes it.
		 *
		 * @param {import('./djibb/memory.js').MemoryDjibb} world
		 * @param {string} giver
		 * @param {{ id: string, description: string, count?: number }} row
		 */
		async function writeRow(world, giver, { id, description, count = 1 }) {
			const claimsId = await ids(ring).claims(W.ryan);
			const entity = await world.gateway(giver).readEntity(claimsId);
			const section = entity?.groups.find((g) => g.name === 'Claims');
			if (!section) throw new Error(`${giver} can't see the Claims section`);
			await world.gateway(giver).apply(claimsId, [
				{
					name: 'createListItem',
					args: {
						item: {
							type: 'item',
							id,
							name: SCARF,
							description,
							parent_element_ref: section.id,
							references_entity_id: W.ryan,
							value: { value: count, target_value: 1, unit: '' },
							time_created: '2026-12-06T00:00:00.000Z',
							time_updated: '2026-12-06T00:00:00.000Z',
							time_deleted: null,
							version: 0
						}
					}
				}
			]);
		}

		/**
		 * A raw `setItemQuantity`, as any checker may send on any row.
		 *
		 * @param {import('./djibb/memory.js').MemoryDjibb} world
		 * @param {string} by
		 * @param {string} id
		 * @param {number} value
		 */
		async function setCount(world, by, id, value) {
			await world.gateway(by).apply(await ids(ring).claims(W.ryan), [
				{
					name: 'setItemQuantity',
					args: {
						itemId: id,
						quantity: { target_value: 1, unit: '', value }
					}
				}
			]);
		}

		/** @param {import('./djibb/memory.js').MemoryDjibb} world @param {string} id */
		async function row(world, id) {
			const e = world.entities.get(await ids(ring).claims(W.ryan));
			const el = e?.elements.get(id);
			return { count: el?.value.value, description: el?.description ?? '' };
		}

		/**
		 * The service's own succeeded writes on Claims(W.ryan), by mutator.
		 *
		 * @param {import('./djibb/memory.js').MemoryDjibb} world
		 */
		async function serviceWrites(world) {
			const e = world.entities.get(await ids(ring).claims(W.ryan));
			return (e?.audit ?? []).filter(
				(a) =>
					a.accountId === SERVICE_ACCOUNT_ID &&
					a.status === 'succeeded' &&
					(a.name === 'setItemQuantity' || a.name === 'setItemFields')
			);
		}

		/** B claims (named), B raises it to 2, C claims with a forged `Signed: <B>`. */
		async function tampered() {
			const { world, ctx } = await sharedThree();
			await writeRow(world, MAY, { id: ROW_B, description: text('now') });
			await setCount(world, MAY, ROW_B, 2);
			await writeRow(world, JOE, {
				id: ROW_C,
				description: text('never', `\nSigned: ${MAY}`)
			});
			return { world, ctx };
		}

		it('done: C zeroes B’s claim with a raw push, and the next reconcile restores it to B’s last count', async () => {
			const { world, ctx } = await tampered();
			await reconcileExchange(ctx, EX, ORG);
			await setCount(world, JOE, ROW_B, 0);
			expect((await row(world, ROW_B)).count).toBe(0);
			await reconcileExchange(ctx, EX, ORG);
			expect((await row(world, ROW_B)).count).toBe(2);
			// Inflated, too.
			await setCount(world, JOE, ROW_B, 9);
			await reconcileExchange(ctx, EX, JOE);
			expect((await row(world, ROW_B)).count).toBe(2);
		});

		it('an author’s own change, even to 0, is never “restored”; nor is a count changed after the snapshot', async () => {
			const { world, ctx } = await tampered();
			await reconcileExchange(ctx, EX, ORG);
			await setCount(world, MAY, ROW_B, 0);
			await reconcileExchange(ctx, EX, ORG);
			expect((await row(world, ROW_B)).count).toBe(0);

			// C tampers; a reconcile reads it; B's own write lands before the
			// restore does: the restore is superseded and B's write stands.
			await setCount(world, JOE, ROW_B, 5);
			const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true });
			await setCount(world, MAY, ROW_B, 1);
			const results = await repair(ctx.gateway, planRepairs(s));
			expect(
				results.find((r) => r.step.type === 'ensureItemQuantity')?.outcome
			).toBe('superseded');
			expect((await row(world, ROW_B)).count).toBe(1);
		});

		it('never undoes the author’s own write after the snapshot, even one setting the very value the restore planned from', async () => {
			const { world, ctx } = await tampered();
			await reconcileExchange(ctx, EX, ORG);
			// C zeroes B's row; a reconcile reads it and plans 0 → 2.
			await setCount(world, JOE, ROW_B, 0);
			const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true });
			const steps = planRepairs(s);
			expect(steps).toEqual([
				expect.objectContaining({ type: 'ensureItemQuantity', itemId: ROW_B })
			]);
			// Then B retracts: 0 again, by B. The count reads as planned…
			await setCount(world, MAY, ROW_B, 0);
			const results = await repair(ctx.gateway, steps);
			// …but the newest log page shows B's own write: skipped.
			expect(results.map((r) => r.outcome)).toEqual(['superseded']);
			expect((await row(world, ROW_B)).count).toBe(0);
			// And the next reconcile keeps B's 0: it's B's last write.
			await reconcileExchange(ctx, EX, ORG);
			expect((await row(world, ROW_B)).count).toBe(0);
		});

		it('the reviewer’s long forged row is left alone, and never stops a reconcile or a sign', async () => {
			const { world, ctx } = await tampered();
			let forged = `Exchange: ${EX}\nSign: never\nSigned:${MAY}\n`;
			while (forged.length + 13 <= 19_994) forged += 'Item:a\n';
			forged = `${forged}Item:`.padEnd(19_994, 'a');
			await writeRow(world, JOE, { id: 'i/JoeLongForgedAAAAAA', description: forged });
			const claimsId = await ids(ring).claims(W.ryan);
			const joe = await reconcileExchange(ctx, EX, JOE);
			// The answer came back, with the rest repaired.
			expect(joe.visible.claims[W.ryan]?.claimsId).toBe(claimsId);
			expect((await row(world, ROW_C)).description).not.toContain('Signed:');
			// The long row is untouched (no write djibb would refuse), and
			// names nobody.
			expect((await row(world, 'i/JoeLongForgedAAAAAA')).description).toBe(forged);
			expect(joe.visible.signed[claimsId]).toEqual({ [ROW_B]: SLOT.may });
			// No refused write was even sent.
			expect(
				world.outcomes.filter((o) => o.id === claimsId && typeof o.outcome === 'object')
			).toEqual([]);
			// Signing still works for everyone else.
			await writeRow(world, MAY, { id: ROW_B2, description: text('never') });
			expect(await signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B2 })).toEqual({
				claimId: ROW_B2,
				signed: true
			});
		});

		it('a repair that fails outright never fails the reconcile or its role steps', async () => {
			const { world, ctx } = await tampered();
			const claimsId = await ids(ring).claims(W.ryan);
			// Every write to Claims(W.ryan) blows up in transport.
			const broken = {
				...ctx,
				gateway: {
					...ctx.gateway,
					/** @type {typeof ctx.gateway.apply} */
					apply: async (id, mutations) => {
						if (id === claimsId && mutations.some((m) => m.name !== 'changeMemberRole'))
							throw new GatewayError('transport', 'boom');
						return ctx.gateway.apply(id, mutations);
					}
				}
			};
			// A role step is owed in the same run: Joe lost checker somehow.
			world.setRole(claimsId, JOE, null);
			/** @type {unknown[][]} */
			const errors = [];
			const spy = console.error;
			console.error = (...a) => errors.push(a);
			try {
				const view = await reconcileExchange(broken, EX, JOE);
				expect(view.visible.claims[W.ryan]?.claimsId).toBe(claimsId);
			} finally {
				console.error = spy;
			}
			expect(roleOnClaims(world, claimsId, JOE)).toBe('checker');
			expect((await row(world, ROW_C)).description).toContain('Signed:');
			expect(errors.some((e) => String(e[0]).includes('Claims repair failed'))).toBe(true);
		});

		it('sends each Claims’ repairs as one push, and repairs at most 20 rows a run', async () => {
			const { world, ctx } = await tampered();
			await setCount(world, JOE, ROW_B, 0);
			const claimsId = await ids(ring).claims(W.ryan);
			const before = world.pushes.length;
			await reconcileExchange(ctx, EX, ORG);
			const repairs = world.pushes
				.slice(before)
				.filter((p) => p.id === claimsId && p.accountId === SERVICE_ACCOUNT_ID);
			expect(repairs).toEqual([
				expect.objectContaining({
					names: ['setItemQuantity', 'setItemFields', 'setItemFields']
				})
			]);

			// 25 forged rows: 20 repaired now, the rest by the next reconcile.
			for (let i = 0; i < 25; i++) {
				await writeRow(world, JOE, {
					id: `i/JoeBulk${String(i).padStart(2, '0')}AAAAAAAAAA`,
					description: text('never', `\nSigned: ${MAY}`)
				});
			}
			const forgedLeft = async () =>
				[...(world.entities.get(claimsId)?.elements.values() ?? [])].filter(
					(e) => e.id.startsWith('i/JoeBulk') && e.description.includes('Signed:')
				).length;
			await reconcileExchange(ctx, EX, ORG);
			expect(await forgedLeft()).toBe(5);
			await reconcileExchange(ctx, EX, ORG);
			expect(await forgedLeft()).toBe(0);

			// The starvation attack: 25 forged rows with ids that sort first,
			// then B's claim zeroed. The restore still happens in this run.
			for (let i = 0; i < 25; i++) {
				await writeRow(world, JOE, {
					id: `i/0${String(i).padStart(2, '0')}AAAAAAAAAAAAAAAAA`,
					description: text('never', `\nSigned: ${MAY}`)
				});
			}
			await setCount(world, JOE, ROW_B, 0);
			await reconcileExchange(ctx, EX, ORG);
			expect((await row(world, ROW_B)).count).toBe(2);
		});

		it('fails soft on a Claims log past its page budget: no repair, mine or names for it, the answer still comes', async () => {
			const { world, ctx } = await tampered();
			await setCount(world, JOE, ROW_B, 0);
			const claimsId = await ids(ring).claims(W.ryan);
			/** @type {unknown[][]} */
			const errors = [];
			const spy = console.error;
			console.error = (...a) => errors.push(a);
			/** @type {Awaited<ReturnType<typeof reconcileExchange>>} */
			let view;
			try {
				// A budget of 0 pages: every Claims log is past it.
				view = await reconcileExchange({ ...ctx, claimsAuditPages: 0 }, EX, MAY);
			} finally {
				console.error = spy;
			}
			expect(view.visible.claims[W.ryan]?.claimsId).toBe(claimsId);
			expect(view.visible.mine[claimsId]).toBeUndefined();
			expect(view.visible.myCounts[claimsId]).toBeUndefined();
			expect(view.visible.given[claimsId]).toBeUndefined();
			expect(view.visible.signed[claimsId]).toBeUndefined();
			expect((await row(world, ROW_B)).count).toBe(0);
			// A structured ALERT, naming the Claims, the Exchange and the pages.
			expect(errors).toContainEqual([
				'hush: ALERT claims-audit-over-budget',
				expect.objectContaining({ claimsId, exchangeId: EX, maxPages: 0 })
			]);
		});

		it('done: a forged `Signed: <B>` on C’s row is removed; B’s named claim is signed by the service', async () => {
			const { world, ctx } = await tampered();
			await reconcileExchange(ctx, EX, ORG);
			const c = await row(world, ROW_C);
			expect(c.description).not.toContain('Signed:');
			expect(c.description).toBe(`A note\n\nExchange: ${EX}\nSign: never\nItem: Scarf`);
			expect((await row(world, ROW_B)).description).toBe(
				`A note\n\nExchange: ${EX}\nSign: now\nSigned: ${MAY}\nItem: Scarf`
			);
		});

		it('a repeat create of B’s row id by C is a no-op: B stays its author', async () => {
			const { world, ctx } = await tampered();
			await writeRow(world, JOE, {
				id: ROW_B,
				description: text('now', `\nSigned: ${JOE}`),
				count: 0
			});
			const joe = await reconcileExchange(ctx, EX, JOE);
			const claimsId = await ids(ring).claims(W.ryan);
			expect(joe.visible.mine[claimsId]).toEqual([ROW_C]);
			expect((await row(world, ROW_B)).description).toContain(`Signed: ${MAY}`);
			expect((await row(world, ROW_B)).count).toBe(2);
		});

		it('done: “mine” for B lists only B’s rows, and C’s only C’s; the giftee is told nothing', async () => {
			const { world, ctx } = await tampered();
			await writeRow(world, MAY, { id: ROW_B2, description: text('never') });
			const claimsId = await ids(ring).claims(W.ryan);
			const may = await reconcileExchange(ctx, EX, MAY);
			expect(may.visible.mine[claimsId]).toEqual([ROW_B2, ROW_B].sort());
			const joe = await reconcileExchange(ctx, EX, JOE);
			expect(joe.visible.mine[claimsId]).toEqual([ROW_C]);
			const ryan = await reconcileExchange(ctx, EX, ORG);
			expect(JSON.stringify(ryan)).not.toContain(claimsId);
			expect(JSON.stringify(ryan)).not.toContain(ROW_B);
		});

		it('S8: “mine” carries each of my rows at the count I last wrote, so my own retraction reads as mine and a zeroing doesn’t', async () => {
			const { world, ctx } = await tampered();
			const claimsId = await ids(ring).claims(W.ryan);
			// B wrote 2. C zeroes it: B's count is still 2.
			await setCount(world, JOE, ROW_B, 0);
			// C retracts their own row: C's count is 0, and it stays 0.
			await setCount(world, JOE, ROW_C, 0);
			const joe = await reconcileExchange(ctx, EX, JOE);
			expect(joe.visible.myCounts[claimsId]).toEqual({ [ROW_C]: 0 });
			expect((await row(world, ROW_C)).count).toBe(0);
			const may = await reconcileExchange(ctx, EX, MAY);
			expect(may.visible.myCounts[claimsId]).toEqual({ [ROW_B]: 2 });
			// B retracts: theirs, never restored.
			await setCount(world, MAY, ROW_B, 0);
			const after = await reconcileExchange(ctx, EX, MAY);
			expect(after.visible.myCounts[claimsId]).toEqual({ [ROW_B]: 0 });
			expect((await row(world, ROW_B)).count).toBe(0);
			// The giftee is handed nothing.
			const ryan = await reconcileExchange(ctx, EX, ORG);
			expect(ryan.visible.myCounts).not.toHaveProperty(claimsId);
			expect(JSON.stringify(ryan)).not.toContain(ROW_B);
		});

		describe('given elsewhere (S8, GH #112): rows from another Exchange whose occasion is over', () => {
			const PAST = 'l/LastYearExchangeAAAAA';
			const FUTURE = 'l/NextYearExchangeAAAAA';
			const STRANGER = 'l/NotAnExchangeAAAAAAAA';
			const HIDDEN = 'l/UnreadableExchangeAA';

			/**
			 * @param {import('./djibb/memory.js').MemoryDjibb} world
			 * @param {string} id
			 * @param {string} description
			 * @param {boolean} [readable]
			 */
			async function otherList(world, id, description, readable = true) {
				await world.plant(ORG, id, 'Other');
				const e = world.entities.get(id);
				if (!e) throw new Error('not planted');
				e.description = description;
				if (readable) world.setRole(id, SERVICE_ACCOUNT_ID, 'viewer');
			}

			/** @param {string} date @param {string} [zone] */
			const exchangeText = (date, zone) =>
				formatExchangeSettings({
					...parseExchangeSettings(''),
					date,
					timeZone: zone ?? null
				});

			it('names the rows, ids only, and only to givers handed the Claims', async () => {
				const { world, ctx } = await sharedThree();
				await otherList(world, PAST, exchangeText('2026-12-25', 'America/Los_Angeles'));
				await otherList(world, FUTURE, exchangeText('2099-12-25'));
				await otherList(world, STRANGER, 'Just a list');
				await otherList(world, HIDDEN, exchangeText('2020-01-01'), false);
				const rows = {
					past: 'i/MayLastYearAAAAAAAAA',
					future: 'i/MayNextYearAAAAAAAAA',
					stranger: 'i/MayStrangerAAAAAAAAA',
					hidden: 'i/MayHiddenAAAAAAAAAAA',
					here: 'i/MayHereAAAAAAAAAAAAA'
				};
				await writeRow(world, MAY, { id: rows.past, description: `Exchange: ${PAST}\nSign: never` });
				await writeRow(world, MAY, { id: rows.future, description: `Exchange: ${FUTURE}\nSign: never` });
				await writeRow(world, MAY, { id: rows.stranger, description: `Exchange: ${STRANGER}\nSign: never` });
				await writeRow(world, MAY, { id: rows.hidden, description: `Exchange: ${HIDDEN}\nSign: never` });
				await writeRow(world, MAY, { id: rows.here, description: text('never') });
				const claimsId = await ids(ring).claims(W.ryan);

				// 2026-12-26 07:00 UTC is still the 25th in Los Angeles.
				const at = (/** @type {string} */ iso) => ({ ...ctx, now: () => new Date(iso) });
				const early = await reconcileExchange(at('2026-12-26T07:00:00Z'), EX, JOE);
				expect(early.visible.given[claimsId]).toEqual([]);
				const later = await reconcileExchange(at('2026-12-26T09:00:00Z'), EX, JOE);
				expect(later.visible.given[claimsId]).toEqual([rows.past]);
				// Nothing about the other Exchange itself goes out.
				const said = JSON.stringify(later);
				for (const id of [PAST, FUTURE, STRANGER, HIDDEN]) expect(said).not.toContain(id);
				expect(said).not.toContain('2026-12-25');
				// The giftee is handed no Claims, so no rows.
				const ryan = await reconcileExchange(at('2026-12-26T09:00:00Z'), EX, ORG);
				expect(ryan.visible.given).not.toHaveProperty(claimsId);
			});

			it('with no zone set, reads the date in the last zone on Earth: never called over early', async () => {
				const { world, ctx } = await sharedThree();
				await otherList(world, PAST, exchangeText('2026-12-25'));
				const row = 'i/MayNoZoneAAAAAAAAAAAA';
				await writeRow(world, MAY, { id: row, description: `Exchange: ${PAST}\nSign: never` });
				const claimsId = await ids(ring).claims(W.ryan);
				const at = (/** @type {string} */ iso) => ({ ...ctx, now: () => new Date(iso) });
				// 2026-12-26 11:00 UTC: still the 25th at UTC−12 (mid-afternoon
				// on the 26th would be "over" in UTC; the party may be in Hawaii).
				const before = await reconcileExchange(at('2026-12-26T11:00:00Z'), EX, JOE);
				expect(before.visible.given[claimsId]).toEqual([]);
				const after = await reconcileExchange(at('2026-12-26T12:00:00Z'), EX, JOE);
				expect(after.visible.given[claimsId]).toEqual([row]);
			});

			it('names only live rows: a retracted one isn’t a claim to call given', async () => {
				const { world, ctx } = await sharedThree();
				await otherList(world, PAST, exchangeText('2020-12-25'));
				const live = 'i/MayLiveAAAAAAAAAAAAAA';
				const gone = 'i/MayRetractedAAAAAAAAA';
				await writeRow(world, MAY, { id: live, description: `Exchange: ${PAST}\nSign: never` });
				await writeRow(world, MAY, { id: gone, description: `Exchange: ${PAST}\nSign: never` });
				await setCount(world, MAY, gone, 0);
				const joe = await reconcileExchange(ctx, EX, JOE);
				expect(joe.visible.given[await ids(ring).claims(W.ryan)]).toEqual([live]);
			});

			it('a failed read of another Exchange (transport, 5xx, rate limit) leaves it unknown and the reconcile completes', async () => {
				const { world, ctx } = await sharedThree();
				await otherList(world, PAST, exchangeText('2020-12-25'));
				const row = 'i/MayLastYearAAAAAAAAA';
				await writeRow(world, MAY, { id: row, description: `Exchange: ${PAST}\nSign: never` });
				const flaky = {
					...ctx,
					gateway: {
						...ctx.gateway,
						/** @param {string} id */
						readEntity: async (id) => {
							if (id === PAST) throw new Error('503 Service Unavailable');
							return ctx.gateway.readEntity(id);
						}
					}
				};
				const joe = await reconcileExchange(flaky, EX, JOE);
				const claimsId = await ids(ring).claims(W.ryan);
				// The answer came back whole; that row just isn't called given.
				expect(joe.visible.claims[W.ryan]?.claimsId).toBe(claimsId);
				expect(joe.visible.mine[claimsId]).toEqual([]);
				expect(joe.visible.given[claimsId]).toEqual([]);
			});

			it('a list kept for years: more than the cap of real Exchanges, the newest are read', async () => {
				const { world, ctx } = await sharedThree();
				const years = OTHER_EXCHANGES_PER_CLAIMS + 3;
				/** @type {string[]} */
				const rows = [];
				for (let n = 0; n < years; n++) {
					const tag = String(n).padStart(2, '0');
					const ex = `l/Year${tag}ExchangeAAAAAAA`;
					await otherList(world, ex, exchangeText(`20${10 + n}-12-25`));
					const id = `i/MayYear${tag}`.padEnd(23, 'A');
					// Each year a different giver… here May, every year.
					await writeRow(world, MAY, { id, description: `Exchange: ${ex}\nSign: never` });
					rows.push(id);
				}
				const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true });
				expect(Object.keys(s.otherExchanges ?? {})).toHaveLength(OTHER_EXCHANGES_PER_CLAIMS);
				const joe = await reconcileExchange(ctx, EX, JOE);
				// The newest years read as given; only the oldest are left unknown.
				expect(joe.visible.given[await ids(ring).claims(W.ryan)]).toEqual(
					rows.slice(years - OTHER_EXCHANGES_PER_CLAIMS).sort()
				);
			});

			it('a flood of made-up Exchanges by one giver, before or after, can’t crowd out another giver’s real one', async () => {
				const { world, ctx } = await sharedThree();
				await otherList(world, PAST, exchangeText('2020-12-25'));
				const flood = async (/** @type {string} */ at) => {
					for (let n = 0; n < OTHER_EXCHANGES_PER_CLAIMS + 5; n++) {
						const tag = String(n).padStart(2, '0');
						await writeRow(world, JOE, {
							id: `i/Joe${at}${tag}`.padEnd(23, 'A'),
							description: `Exchange: ${`l/Flood${at}${tag}`.padEnd(23, 'A')}\nSign: never`
						});
					}
				};
				await flood('B');
				const real = 'i/MayRealAAAAAAAAAAAAAA';
				await writeRow(world, MAY, { id: real, description: `Exchange: ${PAST}\nSign: never` });
				await flood('A');
				const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true });
				expect(Object.keys(s.otherExchanges ?? {})).toHaveLength(OTHER_EXCHANGES_PER_CLAIMS);
				expect(s.otherExchanges?.[PAST]).toEqual({ date: '2020-12-25', timeZone: null });
				const joe = await reconcileExchange(ctx, EX, JOE);
				expect(joe.visible.given[await ids(ring).claims(W.ryan)]).toEqual([real]);
			});

			it('reads at most a bounded number of other Exchanges per Claims', async () => {
				const { world, ctx } = await sharedThree();
				await otherList(world, PAST, exchangeText('2020-12-25'));
				const first = 'i/MayFirstAAAAAAAAAAAA';
				await writeRow(world, MAY, { id: first, description: `Exchange: ${PAST}\nSign: never` });
				// A flood of rows naming made-up Exchanges, after it.
				for (let n = 0; n < OTHER_EXCHANGES_PER_CLAIMS + 5; n++) {
					const tag = String(n).padStart(2, '0');
					await writeRow(world, JOE, {
						id: `i/JoeFlood${tag}AAAAAAAAA`,
						description: `Exchange: l/Flood${tag}AAAAAAAAAAAAA\nSign: never`
					});
				}
				const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true });
				expect(Object.keys(s.otherExchanges ?? {})).toHaveLength(OTHER_EXCHANGES_PER_CLAIMS);
				expect(s.otherExchanges?.[PAST]).toEqual({ date: '2020-12-25', timeZone: null });
				const joe = await reconcileExchange(ctx, EX, JOE);
				expect(joe.visible.given[await ids(ring).claims(W.ryan)]).toEqual([first]);
			});
		});

		it('names only claims the service signed, in this Exchange, by the signer’s slot here', async () => {
			const { world, ctx } = await tampered();
			// An anonymous claim by B, and one B made "in another Exchange".
			await writeRow(world, MAY, { id: ROW_B2, description: text('never') });
			await writeRow(world, MAY, {
				id: 'i/MayElsewhereAAAAAAAA',
				description: `Exchange: l/AnotherExchangeAAAAAA\nSign: now`
			});
			const claimsId = await ids(ring).claims(W.ryan);
			const joe = await reconcileExchange(ctx, EX, JOE);
			expect(joe.visible.signed[claimsId]).toEqual({ [ROW_B]: SLOT.may });
		});

		it('is idempotent: a second reconcile plans and writes nothing more', async () => {
			const { world, ctx } = await tampered();
			await setCount(world, JOE, ROW_B, 0);
			await reconcileExchange(ctx, EX, ORG);
			const writes = (await serviceWrites(world)).length;
			expect(writes).toBe(3); // restore B, sign B, strip C
			const s = await loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true });
			expect(planRepairs(s)).toEqual([]);
			await reconcileExchange(ctx, EX, JOE);
			expect((await serviceWrites(world)).length).toBe(writes);
		});

		it('done: two concurrent reconciles make the same plan and reach one end state', async () => {
			const { world, ctx } = await tampered();
			await reconcileExchange(ctx, EX, ORG);
			await setCount(world, JOE, ROW_B, 0);
			await writeRow(world, JOE, {
				id: 'i/JoeForgedAgainAAAAAA',
				description: text('on the day', `\nSigned: ${MAY}`)
			});
			const before = (await serviceWrites(world)).length;

			const [s1, s2] = await Promise.all([
				loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true }),
				loadSnapshot(ctx.gateway, EX, ctx.ids, { hidden: true })
			]);
			const [p1, p2] = [planRepairs(s1), planRepairs(s2)];
			expect(p1).toEqual(p2);
			expect(plan(s1, new Date())).toEqual(plan(s2, new Date()));
			expect(p1.filter((st) => st.type === 'ensureItemQuantity')).toHaveLength(1);

			const [r1, r2] = await Promise.all([
				repair(ctx.gateway, p1),
				repair(ctx.gateway, p2)
			]);
			// One end state: restored once, stripped once.
			expect((await row(world, ROW_B)).count).toBe(2);
			expect((await row(world, 'i/JoeForgedAgainAAAAAA')).description).not.toContain(
				'Signed:'
			);
			// Exactly one restore and one strip landed (the other run's
			// compare-and-set writes were skipped by djibb), and both runs read
			// the rows back as wanted.
			expect((await serviceWrites(world)).length - before).toBe(2);
			for (const r of [...r1, ...r2]) {
				expect(['changed', 'unchanged']).toContain(r.outcome);
			}

			// And two whole reconciles at once converge too.
			await setCount(world, JOE, ROW_B, 7);
			await Promise.all([
				reconcileExchange(ctx, EX, MAY),
				reconcileExchange(ctx, EX, JOE)
			]);
			expect((await row(world, ROW_B)).count).toBe(2);
		});

		it('reads each Claims(W) audit log once per reconcile, and no other one', async () => {
			const { ctx } = await tampered();
			const counted = counting(ctx);
			await reconcileExchange(counted.ctx, EX, MAY);
			const claimsIds = await Promise.all(
				[W.ryan, W.may, W.joe].map((w) => ids(ring).claims(w))
			);
			for (const id of claimsIds) {
				expect(counted.audits.filter((a) => a === id)).toHaveLength(1);
			}
		});

		describe('the sign call (`Sign: now` straight away)', () => {
			it('signs the caller’s own row, and repairs the rest of Claims(W) in the same pass', async () => {
				const { world, ctx } = await tampered();
				expect(await signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B })).toEqual({
					claimId: ROW_B,
					signed: true
				});
				expect((await row(world, ROW_B)).description).toContain(`Signed: ${MAY}`);
				expect((await row(world, ROW_C)).description).not.toContain('Signed:');
				// Asking again changes nothing.
				const writes = (await serviceWrites(world)).length;
				await signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B });
				expect((await serviceWrites(world)).length).toBe(writes);
			});

			it('signs an anonymous claim at its author’s request', async () => {
				const { world, ctx } = await tampered();
				await writeRow(world, MAY, { id: ROW_B2, description: text('never') });
				await reconcileExchange(ctx, EX, ORG);
				await signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B2 });
				expect((await row(world, ROW_B2)).description).toContain(`Signed: ${MAY}`);
				// And it stays: the text is the service's now.
				await reconcileExchange(ctx, EX, ORG);
				expect((await row(world, ROW_B2)).description).toContain(`Signed: ${MAY}`);
			});

			it('refuses someone else’s row, a row not there yet, a Claims that isn’t the service’s, and a caller who isn’t a giver there now, alike', async () => {
				const { world, ctx } = await tampered();
				const claimsId = await ids(ring).claims(W.ryan);
				for (const [caller, input] of /** @type {const} */ ([
					[JOE, { wishlistId: W.ryan, claimId: ROW_B }],
					[MAY, { wishlistId: W.ryan, claimId: 'i/NotThereYetAAAAAAAAA' }],
					[MAY, { wishlistId: 'l/NoSuchWishlistAAAAAA', claimId: ROW_B }],
					[ORG, { wishlistId: W.ryan, claimId: ROW_B }]
				])) {
					expect((await refused(signClaim(ctx, caller, input))).reason).toBe(
						'not-found'
					);
				}
				// B, its author, once no longer a checker there: refused too.
				world.setRole(claimsId, MAY, null);
				expect(
					(await refused(signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B })))
						.reason
				).toBe('not-found');
				expect((await row(world, ROW_B)).description).not.toContain(`Signed: ${JOE}`);
			});

			it('never says signed when it couldn’t sign: a rewrite past djibb’s cap answers busy', async () => {
				const { world, ctx } = await tampered();
				let long = `Exchange: ${EX}\nSign: never\n`;
				while (long.length + 13 <= 19_999) long += 'Item:a\n';
				long = `${long}Item:`.padEnd(19_999, 'a');
				await writeRow(world, MAY, { id: ROW_B2, description: long });
				expect(
					(await refused(signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B2 })))
						.reason
				).toBe('busy');
				expect((await row(world, ROW_B2)).description).toBe(long);
				// The same with `Sign: now`: still not signed, so still busy.
				const longNow = long.replace('Sign: never', 'Sign: now  ');
				await writeRow(world, MAY, { id: 'i/MayLongNowAAAAAAAAAA', description: longNow });
				expect(
					(
						await refused(
							signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: 'i/MayLongNowAAAAAAAAAA' })
						)
					).reason
				).toBe('busy');
				// Already signed (the service's text names B): that's a yes.
				await signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B });
				expect(await signClaim(ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B })).toEqual({
					claimId: ROW_B,
					signed: true
				});
			});

			it('reads the log only after the row and the caller check out', async () => {
				const { ctx } = await tampered();
				const counted = counting(ctx);
				await refused(
					signClaim(counted.ctx, MAY, { wishlistId: W.ryan, claimId: 'i/NotThereYetAAAAAAAAA' })
				);
				await refused(signClaim(counted.ctx, ORG, { wishlistId: W.ryan, claimId: ROW_B }));
				expect(counted.audits).toEqual([]);
				await signClaim(counted.ctx, MAY, { wishlistId: W.ryan, claimId: ROW_B });
				expect(counted.audits).toHaveLength(1);
			});
		});
	});
});
