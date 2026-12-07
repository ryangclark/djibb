// @ts-check
/**
 * The service's Exchange calls (S4, issue #132): reconcile, hand out a join
 * link, show a link's page before sign-in, and redeem it. Each takes the
 * gateway and the ids as arguments, so the same code runs against the
 * in-memory djibb in tests; the routes under `src/routes/api/` wire them
 * to `service.js`.
 *
 * Every write is a plan step through the executor (`reconcile/`), and every
 * join is confirmed by reading the roster back, never by trusting an ack.
 *
 * Join codes and secrets never appear in a log, an error message or a
 * refusal: refusals carry a reason and, at most, a slot's display name.
 */

import { execute } from './reconcile/execute.js';
import { loadSnapshot } from './reconcile/snapshot.js';
import { plan, planBind, planRelease, planReissue } from './reconcile/plan.js';
import {
	exchangeView,
	isExchange,
	isOpen,
	isOrganizer,
	liveBindings,
	liveSlots,
	roleOn
} from './reconcile/view.js';
import { GatewayError } from './djibb/gateway.js';
import { visibleTo } from './reconcile/visibleTo.js';
import { checkJoinSecret, formatJoinCode, parseJoinCode } from './joinCode.js';
import {
	exchangeTitle,
	parseExchangeSettings
} from '$lib/records/exchangeSettings.js';

/**
 * @typedef {object} ServiceContext
 * @property {import('./djibb/gateway.js').DjibbGateway} gateway Acting as the service.
 * @property {import('./ids.js').Ids} ids
 * @property {() => Date} [now]
 */

/**
 * Why the service said no, in words the client turns into plain copy.
 *
 * - `not-found` (404): no Exchange the service can read at that id.
 * - `not-member` (403): the caller has no part in the Exchange.
 * - `not-organizer` (403): only the Organizer and co-organizers may do this.
 * - `invalid-link` (404): not a live join link (malformed, forged,
 *   reissued, or its slot was removed). Never says which.
 * - `closed` (409): the Exchange isn't open.
 * - `used` (409): someone else already joined through this link.
 * - `elsewhere` (409): the caller already holds another slot (`detail.slot`).
 * - `joined` (409): the slot is taken, so it has no link to hand out.
 * - `gone` (404): the slot isn't on the Exchange List.
 * - `busy` (503): the roster kept moving; try again.
 * - `slow-down` (429): too many calls from this caller (`rateLimit.js`).
 *
 * @typedef {'not-found' | 'not-member' | 'not-organizer' | 'invalid-link' | 'closed' | 'used' | 'elsewhere' | 'joined' | 'gone' | 'busy' | 'slow-down'} RefusalReason
 */

/** @type {Record<RefusalReason, number>} */
const STATUS = {
	'not-found': 404,
	'not-member': 403,
	'not-organizer': 403,
	'invalid-link': 404,
	closed: 409,
	used: 409,
	elsewhere: 409,
	joined: 409,
	gone: 404,
	busy: 503,
	'slow-down': 429
};

export class Refusal extends Error {
	/**
	 * @param {RefusalReason} reason
	 * @param {Record<string, string>} [detail] Safe to show the caller.
	 */
	constructor(reason, detail) {
		super(reason);
		this.name = 'Refusal';
		this.reason = reason;
		this.detail = detail;
		this.status = STATUS[reason];
	}
}

/**
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {{ hidden?: boolean }} [opts]
 */
async function load(ctx, exchangeId, opts = { hidden: false }) {
	try {
		return await loadSnapshot(ctx.gateway, exchangeId, ctx.ids, opts);
	} catch (err) {
		// djibb answers a List the service may not read with 403, not 404.
		// To a caller that is the same as no Exchange at all, so a probe can't
		// tell a private List from a missing one.
		if (
			err instanceof GatewayError &&
			(err.code === 'forbidden' || err.code === 'notFound')
		) {
			throw new Refusal(UNREADABLE);
		}
		throw err;
	}
}

/**
 * The refusal `load` raises for an unreadable Exchange. Every code path
 * maps it: `not-found` for Organizer and member calls, `invalid-link` for
 * a join code (`openCode`).
 *
 * @type {RefusalReason}
 */
const UNREADABLE = 'not-found';

/**
 * @param {ServiceContext} ctx
 * @param {import('./reconcile/steps.js').Step[]} steps
 */
const run = (ctx, steps) =>
	steps.length ? execute(ctx.gateway, steps, { now: ctx.now }) : [];

/**
 * A slot's display name on the Exchange List.
 *
 * @param {import('./reconcile/snapshot.js').Snapshot} s
 * @param {string} slotId
 */
const slotName = (s, slotId) =>
	s.exchange?.items.find((i) => i.id === slotId)?.name ?? '';

/**
 * Reconcile one Exchange for a caller who has a part in it, then say what
 * they may know: their own slot, whether they organize it, and (for
 * Organizers) which slots have joined.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} caller
 */
export async function reconcileExchange(ctx, exchangeId, caller) {
	const s = await load(ctx, exchangeId, { hidden: true });
	if (!isExchange(s)) throw new Refusal('not-found');
	const member =
		roleOn(s, caller) !== null ||
		s.bindings.some((b) => b.accountId === caller);
	if (!member) throw new Refusal('not-member');
	await run(ctx, plan(s, (ctx.now ?? (() => new Date()))()));
	return { ...exchangeView(s, caller), visible: visibleTo(s, caller) };
}

/**
 * A slot's join link, for the Organizer or a co-organizer to send. The
 * same link every time ("copy again") until it is used or `reissue`d.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} slotId
 * @param {string} caller
 * @param {{ reissue?: boolean }} [opts]
 * @returns {Promise<{ code: string, slot: string }>}
 */
export async function linkForSlot(
	ctx,
	exchangeId,
	slotId,
	caller,
	{ reissue = false } = {}
) {
	let s = await load(ctx, exchangeId);
	if (!isExchange(s)) throw new Refusal('not-found');
	if (!isOrganizer(s, caller)) throw new Refusal('not-organizer');
	if (!isOpen(s)) throw new Refusal('closed');
	if (!liveSlots(s).has(slotId)) throw new Refusal('gone');
	if (s.bindings.some((b) => b.slotId === slotId && b.accountId)) {
		throw new Refusal('joined');
	}
	if (reissue) {
		const planned = planReissue(s, slotId);
		if (!planned.ok) throw new Refusal(planned.reason);
		const before = generationOf(s, slotId);
		await run(ctx, planned.steps);
		s = await load(ctx, exchangeId);
		// Confirmed by reading back: the link moved on (ours or a racing
		// reissue's), so the old one is dead either way.
		if (generationOf(s, slotId) <= before) throw new Refusal('busy');
	}
	const secret = await ctx.ids.joinSecret(
		exchangeId,
		slotId,
		generationOf(s, slotId)
	);
	return {
		code: formatJoinCode({
			exchangeId,
			slotId,
			generation: generationOf(s, slotId),
			secret
		}),
		slot: slotName(s, slotId)
	};
}

/**
 * @param {import('./reconcile/snapshot.js').Snapshot} s
 * @param {string} slotId
 */
const generationOf = (s, slotId) =>
	s.rosterSlots.find((r) => r.slotId === slotId)?.link ?? 1;

/**
 * Check a join code, then the roster. Anything wrong is `invalid-link`,
 * whatever it was, so a probe learns nothing.
 *
 * 1. The secret, with no I/O: a code this service didn't make is refused
 *    before anything is read from djibb.
 * 2. Only then the Exchange and its roster (no audit logs): the List must be
 *    a readable Exchange, the slot live, and the code's generation the
 *    slot's current `Link:`, so a reissued link is dead.
 *
 * @param {ServiceContext} ctx
 * @param {unknown} code
 */
async function openCode(ctx, code) {
	const parsed = parseJoinCode(code);
	if (!parsed || !(await checkJoinSecret(ctx.ids, parsed))) {
		throw new Refusal('invalid-link');
	}
	let s;
	try {
		s = await load(ctx, parsed.exchangeId);
	} catch (err) {
		if (err instanceof Refusal) throw new Refusal('invalid-link');
		throw err;
	}
	const known =
		isExchange(s) &&
		liveSlots(s).has(parsed.slotId) &&
		generationOf(s, parsed.slotId) === parsed.generation;
	if (!known) throw new Refusal('invalid-link');
	return { s, slotId: parsed.slotId };
}

/**
 * What a join link's page shows before sign-in: the Exchange's name, its
 * Organizer, its date and the slot (ADR 0002 GH #117). Never the other
 * participants, any Wishlist, or whether names are drawn.
 *
 * @param {ServiceContext} ctx
 * @param {unknown} code
 * @returns {Promise<{ exchange: string, organizer: string, date: string | null, slot: string }>}
 */
export async function previewJoin(ctx, code) {
	const { s, slotId } = await openCode(ctx, code);
	if (!isOpen(s)) throw new Refusal('closed');
	if (s.bindings.some((b) => b.slotId === slotId && b.accountId)) {
		throw new Refusal('used');
	}
	const exchange = /** @type {import('./djibb/gateway.js').EntitySnapshot} */ (
		s.exchange
	);
	const settings = parseExchangeSettings(exchange.description);
	return {
		exchange: exchangeTitle(exchange.name, settings),
		organizer: settings.organizer,
		date: settings.date,
		slot: slotName(s, slotId)
	};
}

/**
 * Redeem a join link: bind the caller to its slot and make them a `viewer`
 * on the Exchange. Opening your own link again is fine; anyone else's
 * reuse, or a second slot for the same account, is refused.
 *
 * @param {ServiceContext} ctx
 * @param {unknown} code
 * @param {string} caller
 */
export async function redeemJoin(ctx, code, caller) {
	const { s, slotId } = await openCode(ctx, code);
	return bind(ctx, s, slotId, caller);
}

/**
 * "That's me": the Organizer (or a co-organizer) takes a slot themselves,
 * without a link.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} slotId
 * @param {string} caller
 */
export async function bindSelf(ctx, exchangeId, slotId, caller) {
	const s = await load(ctx, exchangeId);
	if (!isExchange(s)) throw new Refusal('not-found');
	if (!isOrganizer(s, caller)) throw new Refusal('not-organizer');
	return bind(ctx, s, slotId, caller);
}

/**
 * Bind, confirm by reading the roster back, settle a lost race, then
 * reconcile so the caller is a `viewer` at once.
 *
 * @param {ServiceContext} ctx
 * @param {import('./reconcile/snapshot.js').Snapshot} s
 * @param {string} slotId
 * @param {string} caller
 * @returns {Promise<{ exchangeId: string, slotId: string }>}
 */
async function bind(ctx, s, slotId, caller) {
	const planned = planBind(s, slotId, caller);
	if (!planned.ok) {
		throw planned.reason === 'elsewhere'
			? new Refusal('elsewhere', { slot: slotName(s, planned.slotId) })
			: new Refusal(
					planned.reason === 'gone' ? 'invalid-link' : planned.reason
				);
	}
	await run(ctx, planned.steps);

	let after = await load(ctx, s.exchangeId);
	const holder = after.bindings.find((b) => b.slotId === slotId)?.accountId;
	if (holder !== caller) {
		// Someone else's join landed first.
		throw new Refusal(holder ? 'used' : 'busy');
	}
	// One slot per account: two links redeemed at once by the same account
	// can both land. Whoever sees the other backs out of their own slot, so
	// at most one binding survives. Only live slots count: a binding left on
	// a removed slot binds nobody.
	const other = liveBindings(after).find(
		(b) => b.accountId === caller && b.slotId !== slotId
	);
	if (other) {
		await run(ctx, planRelease(after, slotId, caller));
		// If the other join backed out too, the account holds no slot, and
		// "you already joined as …" would be false: say try again instead.
		const settled = await load(ctx, s.exchangeId);
		const kept = liveBindings(settled).find((b) => b.accountId === caller);
		if (!kept) throw new Refusal('busy');
		throw new Refusal('elsewhere', { slot: slotName(settled, kept.slotId) });
	}

	await run(ctx, plan(after, (ctx.now ?? (() => new Date()))()));
	after = await load(ctx, s.exchangeId);
	if (roleOn(after, caller) === null) throw new Refusal('busy');
	return { exchangeId: s.exchangeId, slotId };
}
