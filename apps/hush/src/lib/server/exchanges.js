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

import { roleAtLeast } from '@djibb/protocol/auth/rules';
import { ExecuteError, StepError, execute } from './reconcile/execute.js';
import {
	CLAIMS_AUDIT_PAGES,
	loadClaims,
	loadSnapshot
} from './reconcile/snapshot.js';
import {
	MAX_REPAIRS_PER_RUN,
	claimLedger,
	integritySteps,
	planRepairs,
	serviceSignedBy
} from './reconcile/integrity.js';
import { repair } from './reconcile/repair.js';
import {
	claimsGrantWanted,
	claimsOffFor,
	recordedGiftees,
	grantWanted,
	plan,
	planBind,
	planRelease,
	planReissue,
	planSeeClaims,
	planShare
} from './reconcile/plan.js';
import { everBrought } from '$lib/records/rosterSlot.js';
import { parseClaimsHeader } from '$lib/records/claimsHeader.js';
import { hushMarkerKinds } from '$lib/records/hushMarker.js';
import {
	shareState,
	exchangeView,
	isExchange,
	isOpen,
	isOrganizer,
	liveBindings,
	liveRows,
	liveSlots,
	roleOn,
	sharedListOf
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
 * @property {number} [claimsAuditPages] The page budget per Claims(W) log
 *   (`CLAIMS_AUDIT_PAGES` by default; tests lower it).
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
 * - `not-joined` (403): the caller can see the Exchange (an Organizer, say)
 *   but holds no participant's place in it, so has no list to bring.
 * - `cant-edit` (403): the owner proof failed: the caller can't edit the
 *   list they tried to bring.
 * - `not-shareable` (422): that's a Hush-managed entity (an Exchange, the
 *   roster, Claims), not a person's list.
 * - `giftee` (403): the caller brought that list here (now or before), so
 *   its claims are about them; they can never see them (GH #204).
 * - `not-keeper` (403): only an owner or admin of that list can ask to see
 *   its claims; everyone else who gives here already can.
 * - `not-linked` (404): nobody brings that list to this Exchange.
 * - `claims-off` (409): claims are off for that list here (`detail.why`:
 *   `workspace`, it's filed under a djibb.com Workspace; `not-shared`, it
 *   isn't shared here), so there is nothing to see.
 * - `in-workspace` (422): that list is filed under a djibb.com Workspace,
 *   whose members the service can't see, so its claims couldn't be kept
 *   secret.
 *
 * @typedef {'not-found' | 'not-member' | 'not-organizer' | 'invalid-link' | 'closed' | 'used' | 'elsewhere' | 'joined' | 'gone' | 'busy' | 'slow-down' | 'not-joined' | 'cant-edit' | 'not-shareable' | 'giftee' | 'not-keeper' | 'not-linked' | 'claims-off' | 'in-workspace'} RefusalReason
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
	'slow-down': 429,
	'not-joined': 403,
	'cant-edit': 403,
	'not-shareable': 422,
	giftee: 403,
	'not-keeper': 403,
	'not-linked': 404,
	'claims-off': 409,
	'in-workspace': 422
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
 * @param {{ hidden?: boolean, shared?: boolean, claims?: boolean, claimsAuditPages?: number }} [opts]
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
 * @param {string} exchangeId
 */
const run = (ctx, steps, exchangeId) => executePlan(ctx, exchangeId, steps);

/**
 * Apply one Exchange's plan through the executor, re-checking each grant
 * by its kind (`step.grant`, GH #199) just before it is written:
 *
 * A kind the executor doesn't know, an `exchange` grant on anything but
 * this Exchange, or a `shared-list` grant of anything but `viewer` is a
 * bug, refused as a `guard` failure, never quietly skipped.
 *
 * - `exchange`: no premise; the plan's word stands.
 * - `shared-list`: `grantWanted`, over a fresh read of the Exchange, its
 *   roster and that list's rules. Reconciles aren't serialized: one that
 *   read the roster before an unshare or a removal would otherwise grant
 *   after a later reconcile wrote the revokes off, and nothing would
 *   revoke again. The read is made once per list per run, so the window
 *   left is between that read and the run's last grant on the list.
 * - `claims`: `claimsGrantWanted`, over a fresh read of the Exchange, its
 *   roster and W's rules (once per W per run; Claims follow W's sharing),
 *   and then **again after the write**, on a read made after it, even when
 *   a later step of the run failed. A giver who links W between the first read and
 *   the grant is W's giftee by then; if their own share call's reconcile
 *   read Claims(W) before the grant landed, it saw nothing to take away,
 *   but this second read (made after the grant, so after their roster
 *   write) sees them as a giftee and takes the role straight back. Claims
 *   are the secret, so the window is closed rather than left to the next
 *   reconcile.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {import('./reconcile/steps.js').Step[]} steps
 */
export async function executePlan(ctx, exchangeId, steps) {
	if (steps.length === 0) return [];
	/** @type {Map<string, Promise<import('./reconcile/snapshot.js').Snapshot>>} */
	const fresh = new Map();
	/** Once per list per run. @param {string} listId */
	const premiseFor = (listId) => {
		let read = fresh.get(listId);
		if (!read) {
			read = readPremise(ctx, exchangeId, listId);
			fresh.set(listId, read);
		}
		return read;
	};

	/** @type {import('./reconcile/execute.js').StepResult[]} */
	let done;
	/** @type {ExecuteError | null} */
	let failure = null;
	try {
		done = await execute(ctx.gateway, steps, {
			now: ctx.now,
			claimsIds: (w) => ctx.ids.acrossVersions('claims', w),
			async premise(step) {
				switch (step.grant) {
					case 'exchange':
						// Only the Exchange List's own viewers keep the plan's word.
						if (step.entityId !== exchangeId) {
							throw new StepError(
								'guard',
								step,
								`an 'exchange' grant on ${step.entityId}, not the Exchange`
							);
						}
						return true;
					case 'shared-list':
						if (step.role !== 'viewer') {
							throw new StepError(
								'guard',
								step,
								`a 'shared-list' grant is viewer, got ${step.role}`
							);
						}
						return grantWanted(
							await premiseFor(step.entityId),
							step.entityId,
							step.accountId
						);
					case 'claims': {
						// W's own rules too: Claims follow W's sharing (in v1 a
						// shared list is its Wishlist; lenses will name theirs).
						// And Claims(W)'s `Giftee:` record, read now: who W is
						// for in every Exchange (GH #204).
						let read = fresh.get(step.entityId);
						if (!read) {
							read = readClaimsPremise(ctx, exchangeId, step.wishlistId, step.entityId);
							fresh.set(step.entityId, read);
						}
						return claimsPremiseHolds(await read, step.wishlistId, step.accountId);
					}
					default:
						// Never guessed: an unknown kind is a bug, not a skip.
						throw new StepError(
							'guard',
							step,
							`unknown grant kind ${/** @type {any} */ (step).grant}`
						);
				}
			}
		});
	} catch (err) {
		if (!(err instanceof ExecuteError)) throw err;
		// A later step failed: the Claims grants that did land still get
		// their second check before the failure goes up.
		done = err.done;
		failure = err;
	}

	const undone = [
		...(await recheckClaimsGrants(ctx, exchangeId, done)),
		...(await sweepRecordedGiftees(ctx, done))
	];
	if (failure) throw failure;
	return [...done, ...undone];
}

/**
 * After a `Giftee:` record lands on Claims(W), take a role away from
 * anyone it now names who holds one (GH #204). This closes the race with
 * another Exchange granting them: that grant's own second check either
 * reads the record (and takes it back), or ran before the record was
 * written, in which case the grant landed before it too, and this read,
 * made after the record, sees it. A failed take-back is logged loudly.
 *
 * @param {ServiceContext} ctx
 * @param {import('./reconcile/execute.js').StepResult[]} done
 * @returns {Promise<import('./reconcile/execute.js').StepResult[]>}
 */
async function sweepRecordedGiftees(ctx, done) {
	const recorded = done.flatMap((d) =>
		d.outcome === 'changed' && d.step.type === 'ensureGiftees' ? [d.step] : []
	);
	/** @type {import('./reconcile/execute.js').StepResult[]} */
	const out = [];
	for (const st of recorded) {
		const entity = await ctx.gateway.readEntity(st.entityId).catch(() => null);
		if (!entity) continue;
		const giftees = parseClaimsHeader(entity.description).giftees;
		for (const a of giftees) {
			const role = entity.rules.authorized_accounts[a]?.role;
			if (!role || role === 'owner') continue;
			try {
				out.push(
					...(await execute(ctx.gateway, [
						{ type: 'ensureAbsent', entityId: st.entityId, accountId: a }
					]))
				);
			} catch (err) {
				console.error(
					'hush: ALERT a recorded giftee still holds a role on their Claims',
					{
						claimsId: st.entityId,
						accountId: a,
						error: String(/** @type {any} */ (err)?.message ?? err)
					}
				);
			}
		}
	}
	return out;
}

/**
 * A Claims grant's premise over a fresh read: Claims(W) itself must have
 * been read (an unreadable one says nothing about who W is for, so it is
 * not an empty `Giftee:` record: nobody is granted), and then
 * `claimsGrantWanted`.
 *
 * @param {import('./reconcile/snapshot.js').Snapshot} read From `readClaimsPremise`.
 * @param {string} wishlistId
 * @param {string} account
 */
function claimsPremiseHolds(read, wishlistId, account) {
	if (!read.claims[wishlistId]?.entity) return false;
	return claimsGrantWanted(read, wishlistId, account);
}

/**
 * `readPremise` for W, plus Claims(W) as djibb has it now (its `Giftee:`
 * record): everything `claimsGrantWanted` needs.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} wishlistId
 * @param {string} claimsId
 */
async function readClaimsPremise(ctx, exchangeId, wishlistId, claimsId) {
	const s = await readPremise(ctx, exchangeId, wishlistId);
	const entity = await ctx.gateway.readEntity(claimsId);
	return {
		...s,
		claims: {
			[wishlistId]: {
				id: claimsId,
				olderIds: [],
				entity,
				audit: [],
				sections: { claims: '', suggestions: '' }
			}
		}
	};
}

/**
 * The second check on every Claims grant this run wrote: read the roster
 * and W's rules again, after the write, and take back each grant whose
 * premise no longer holds. If that read fails, every such grant is taken
 * back anyway (the next reconcile re-grants what is still wanted), so a
 * giftee is never left holding one. An undo that fails is logged loudly
 * and the rest still run.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {import('./reconcile/execute.js').StepResult[]} done
 * @returns {Promise<import('./reconcile/execute.js').StepResult[]>}
 */
async function recheckClaimsGrants(ctx, exchangeId, done) {
	const granted = done.flatMap((d) =>
		d.outcome === 'changed' &&
		d.step.type === 'ensureRole' &&
		d.step.grant === 'claims'
			? [d.step]
			: []
	);
	if (granted.length === 0) return [];
	/** @type {Map<string, import('./reconcile/snapshot.js').Snapshot | null>} */
	const after = new Map();
	for (const w of new Set(granted.map((st) => st.wishlistId))) {
		after.set(
			w,
			await readClaimsPremise(
				ctx,
				exchangeId,
				w,
				/** @type {string} */ (granted.find((st) => st.wishlistId === w)?.entityId)
			).catch((err) => {
				console.error(
					'hush: the check after a Claims grant could not read; taking the grants back',
					{ wishlistId: w, error: String(err?.message ?? err) }
				);
				return null;
			})
		);
	}
	/** @type {import('./reconcile/execute.js').StepResult[]} */
	const undone = [];
	for (const st of granted) {
		const read = after.get(st.wishlistId);
		if (read && claimsPremiseHolds(read, st.wishlistId, st.accountId)) continue;
		try {
			undone.push(
				...(await execute(ctx.gateway, [
					{ type: 'ensureAbsent', entityId: st.entityId, accountId: st.accountId }
				]))
			);
		} catch (err) {
			console.error(
				'hush: ALERT a Claims grant that failed its check could not be taken back',
				{
					claimsId: st.entityId,
					accountId: st.accountId,
					error: String(/** @type {any} */ (err)?.message ?? err)
				}
			);
		}
	}
	return undone;
}

/**
 * The Exchange and its roster as djibb has them now: what
 * `claimsGrantWanted` needs.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 */
function readRoster(ctx, exchangeId) {
	return loadSnapshot(ctx.gateway, exchangeId, ctx.ids, {
		hidden: false,
		shared: false
	});
}

/**
 * The Exchange and its roster as djibb has them now, with one shared
 * list's rules: everything `grantWanted` needs.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} listId
 */
async function readPremise(ctx, exchangeId, listId) {
	const s = await readRoster(ctx, exchangeId);
	const entity = await ctx.gateway.readEntity(listId).catch(() => null);
	return {
		...s,
		sharedLists: {
			[listId]: entity
				? {
						rules: entity.rules,
						roleLog: [],
						workspaceId: entity.workspaceId ?? null
					}
				: null
		}
	};
}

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
	const s = await load(ctx, exchangeId, {
		hidden: true,
		claimsAuditPages: ctx.claimsAuditPages
	});
	if (!isExchange(s)) throw new Refusal('not-found');
	const member =
		roleOn(s, caller) !== null ||
		s.bindings.some((b) => b.accountId === caller);
	if (!member) throw new Refusal('not-member');
	const now = (ctx.now ?? (() => new Date()))();
	const steps = plan(s, now);
	const results = await run(ctx, steps, exchangeId);
	// S7: Claims repairs, after the role steps and apart from them. The
	// runner never throws: a repair that fails is logged and left to the
	// next reconcile, and this answer goes out regardless.
	/** @type {import('./reconcile/steps.js').Step[]} */
	let repairs = [];
	try {
		repairs = planRepairs(s);
	} catch (err) {
		console.error('hush: planning the Claims repairs failed; none this run', {
			exchangeId,
			error: String(/** @type {any} */ (err)?.message ?? err)
		});
	}
	await repair(ctx.gateway, repairs);
	// A Claims entity this run created is the caller's to use at once: read
	// the Claims back (the owner check is what makes an id visible), so
	// the first giver to open a list can claim on it without a second call.
	// Only the created ones are swapped in: the rest keep the audit log this
	// run read ("mine" and named claims come from it).
	const created = new Set(
		steps.flatMap((st) => (st.type === 'createOwned' ? [st.entityId] : []))
	);
	const seen = Object.values(s.claims).some((c) => created.has(c.id))
		? await (async () => {
				const fresh = (
					await load(ctx, exchangeId, {
						hidden: false,
						shared: false,
						claims: true
					})
				).claims;
				return {
					...s,
					claims: Object.fromEntries(
						Object.entries(s.claims).map(([w, c]) => [
							w,
							created.has(c.id) && fresh[w] ? fresh[w] : c
						])
					)
				};
			})()
		: s;
	return {
		...exchangeView(s, caller),
		visible: visibleTo(seen, caller, results, now)
	};
}

/**
 * Sign the caller's own claim now (GH #114: a named claim, `Sign: now`, is
 * signed by the service straight away; ADR 0003: signing your own claim at
 * your request). Reads Claims(W) and its whole log once, checks in the log
 * that the caller wrote the row, and writes `Signed: <caller>` on it. The
 * same pass repairs the rest of Claims(W) (`integritySteps`): a forged
 * `Signed:` is removed when a claim is made, not only at `reconcile`.
 *
 * Refused as `not-found` when Claims(W) isn't the service's, or the row
 * isn't there yet or isn't the caller's: one answer for all, so a caller
 * learns nothing about a row they didn't write. The client retries while
 * its own write is still on the way to djibb.
 *
 * @param {ServiceContext} ctx
 * @param {string} caller
 * @param {{ wishlistId: string, claimId: string }} input
 * @returns {Promise<{ claimId: string, signed: true }>}
 */
export async function signClaim(ctx, caller, { wishlistId, claimId }) {
	// The entity first, and only then its log: a row that isn't there, or a
	// caller who isn't a giver on it now, costs no log read.
	const found = await loadClaims(ctx.gateway, ctx.ids, wishlistId, {
		audit: false
	});
	if (
		!found.entity ||
		!found.entity.items.some((i) => i.id === claimId) ||
		found.entity.rules.authorized_accounts[caller]?.role !== 'checker'
	) {
		throw new Refusal('not-found');
	}
	/** @type {import('./djibb/gateway.js').AuditEntry[]} */
	let audit;
	try {
		audit = await ctx.gateway.readAudit(found.id, {
			maxPages: ctx.claimsAuditPages ?? CLAIMS_AUDIT_PAGES
		});
	} catch (err) {
		if (err instanceof GatewayError && err.code === 'tooLong') {
			throw new Refusal('busy');
		}
		throw err;
	}
	const c = { ...found, audit, audited: true };
	const ledger = claimLedger(audit, ctx.gateway.accountId);
	if (ledger.get(claimId)?.author !== caller) throw new Refusal('not-found');
	const steps = integritySteps(c, ctx.gateway.accountId, {
		sign: new Set([claimId]),
		ledger,
		maxRows: MAX_REPAIRS_PER_RUN
	});
	const results = await repair(ctx.gateway, steps);
	// Say signed only when it is: the caller's row's text step landed (or
	// was already so), or no step was needed because the service's own
	// text already names them. A row the length guard dropped, or a write
	// that failed, is `busy`: the claim stays anonymous.
	const mine = results.filter(
		(r) => r.step.itemId === claimId && r.step.type === 'ensureItemFields'
	);
	const row = found.entity.items.find((i) => i.id === claimId);
	const alreadySigned =
		mine.length === 0 &&
		row !== undefined &&
		serviceSignedBy(row, ledger) === caller;
	const landed =
		mine.length > 0 && mine.every((r) => r.outcome === 'changed' || r.outcome === 'unchanged');
	if (!alreadySigned && !landed) throw new Refusal('busy');
	return { claimId, signed: true };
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
		await run(ctx, planned.steps, exchangeId);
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
	await run(ctx, planned.steps, s.exchangeId);

	// With the shared lists' rules and the Claims, so the reconcile below
	// grants the joiner `viewer` on the lists already shared, and `checker`
	// on their Claims, at once.
	let after = await load(ctx, s.exchangeId, {
		hidden: false,
		shared: true,
		claims: true
	});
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
		await run(ctx, planRelease(after, slotId, caller), s.exchangeId);
		// If the other join backed out too, the account holds no slot, and
		// "you already joined as …" would be false: say try again instead.
		const settled = await load(ctx, s.exchangeId);
		const kept = liveBindings(settled).find((b) => b.accountId === caller);
		if (!kept) throw new Refusal('busy');
		throw new Refusal('elsewhere', { slot: slotName(settled, kept.slotId) });
	}

	await run(ctx, plan(after, (ctx.now ?? (() => new Date()))()), s.exchangeId);
	after = await load(ctx, s.exchangeId);
	if (roleOn(after, caller) === null) throw new Refusal('busy');
	return { exchangeId: s.exchangeId, slotId };
}

/**
 * Bring a shared list to an Exchange (Hush ADR 0003 §Owner proof, GH #84,
 * #125): the caller links their Wishlist to their own place, or stops
 * sharing it (`wishlistId: null`).
 *
 * 1. The caller must hold a live slot. Linking needs an open Exchange;
 *    stopping doesn't.
 * 2. **Owner proof:** `proveList` reads the list once with the caller's own
 *    token (the route's closure; the token goes no further), and the caller
 *    must be at least `editor` there. Linking a list you can't edit is
 *    refused, and so is a Hush-managed entity (`not-shareable`).
 * 3. The binding is recorded on the caller's roster line, the old list as
 *    an `Unshared:` tombstone, and confirmed by reading it back.
 * 4. A reconcile writes the display pointer, revokes what the tombstone is
 *    owed, and grants every other participant `viewer` on the new list,
 *    but only once the service is `admin` there *and* the caller is
 *    `admin` or `owner` there. Until then the binding stands, invisible:
 *    `waitingFor` says what for (`service`: the caller's client can make
 *    the service admin, then call again; `owner`: only the owner can).
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} caller
 * @param {{
 *   wishlistId: string | null,
 *   proveList: (listId: string) => Promise<import('./djibb/gateway.js').CallerView | null>
 * }} input
 * @returns {Promise<{ exchangeId: string, slotId: string, listId: string | null, visible: boolean, waitingFor: 'owner' | 'service' | null }>}
 */
export async function shareList(ctx, exchangeId, caller, { wishlistId, proveList }) {
	const s = await load(ctx, exchangeId, { hidden: false, shared: true });
	if (!isExchange(s)) throw new Refusal('not-found');
	const mine = liveBindings(s).find((b) => b.accountId === caller);
	if (!mine) {
		throw new Refusal(roleOn(s, caller) === null ? 'not-member' : 'not-joined');
	}
	// Stopping is allowed on a closed Exchange, so a closed one never
	// freezes a list open; linking is not.
	if (!isOpen(s) && wishlistId !== null) throw new Refusal('closed');
	if (wishlistId !== null) {
		const view = await proveList(wishlistId);
		if (!view || !roleAtLeast(view.role, 'editor')) {
			throw new Refusal('cant-edit');
		}
		if (hushManaged(s, wishlistId, view)) throw new Refusal('not-shareable');
		// Filed under a djibb.com Workspace: its members hold roles the
		// service can't see, so its claims couldn't be kept secret (GH #204).
		if (view.workspaceId) throw new Refusal('in-workspace');
	}

	const planned = planShare(s, mine.slotId, wishlistId);
	if (!planned.ok) {
		throw new Refusal(planned.reason === 'elsewhere' ? 'busy' : planned.reason);
	}
	await run(ctx, planned.steps, exchangeId);

	// With the Claims, so the reconcile below creates Claims(W) for a new
	// W, takes the caller (now W's giftee) out of it, and gives the others
	// `checker` there at once.
	const after = await load(ctx, exchangeId, {
		hidden: false,
		shared: true,
		claims: true
	});
	const line = after.rosterSlots.find((r) => r.slotId === mine.slotId);
	// Confirmed by reading back: the line says what this call wrote.
	if (
		!line ||
		line.accountId !== caller ||
		line.wishlistId !== wishlistId ||
		line.lensId !== null
	) {
		throw new Refusal('busy');
	}
	// The roster now owes every revoke (the old list is a tombstone on the
	// line), so this reconcile does them, and if it dies or a racing one
	// re-grants, the next reconcile does them again. Write-offs (the roster
	// writes that clear a tombstone or mark a line) are left to a later
	// reconcile, so one that raced this call has time to land first.
	const steps = plan(after, (ctx.now ?? (() => new Date()))()).filter(
		(st) => !(st.type === 'ensureItemFields' && st.entityId === after.roster.id)
	);
	await run(ctx, steps, exchangeId);
	const listId = sharedListOf(line);
	return {
		exchangeId,
		slotId: mine.slotId,
		listId,
		...(listId
			? (({ visible, waitingFor }) => ({ visible, waitingFor }))(
					shareState(after, listId, caller)
				)
			: { visible: false, waitingFor: null })
	};
}

/**
 * "Show me what's claimed" (GH #204): an owner or admin of a list someone
 * brings here asks to see its claims, or stops (`on: false`). Owners and
 * admins of W are kept out of Claims(W) by default, because a list's
 * keeper is usually its giftee or close to them; a parent helping choose
 * for a child's list can opt in, per Exchange and per list.
 *
 * 1. The caller must hold a live slot. Turning it on needs an open
 *    Exchange; turning it off doesn't.
 * 2. Turning it on: a live line here must bring W (`not-linked`); the
 *    caller must never have brought W here (`giftee`, checked from the
 *    roster before their token is used); and **owner proof**: `proveList`
 *    reads W once with the caller's own token, and they must hold `owner`
 *    or `admin` there (`not-keeper`).
 * 3. The opt-in is recorded on the caller's roster line (`Sees claims:`)
 *    and confirmed by reading it back.
 * 4. A reconcile (with the Claims and W's rules) grants or takes back
 *    `checker` on Claims(W) at once. The planner honours the opt-in only
 *    while the caller is still not a bringer, so a giftee never gets there.
 *
 * @param {ServiceContext} ctx
 * @param {string} exchangeId
 * @param {string} caller
 * @param {{
 *   wishlistId: string,
 *   on: boolean,
 *   proveList: (listId: string) => Promise<import('./djibb/gateway.js').CallerView | null>
 * }} input
 * @returns {Promise<{ exchangeId: string, wishlistId: string, seesClaims: boolean }>}
 */
export async function seeClaims(ctx, exchangeId, caller, { wishlistId, on, proveList }) {
	const opts = { hidden: false, shared: true, claims: true };
	const s = await load(ctx, exchangeId, opts);
	if (!isExchange(s)) throw new Refusal('not-found');
	const mine = liveBindings(s).find((b) => b.accountId === caller);
	if (!mine) {
		throw new Refusal(roleOn(s, caller) === null ? 'not-member' : 'not-joined');
	}
	if (on) {
		if (!isOpen(s)) throw new Refusal('closed');
		if (!liveRows(s).some((r) => r.wishlistId === wishlistId)) {
			throw new Refusal('not-linked');
		}
		// A giftee here (any line, now or ever) or anywhere (Claims(W)'s
		// `Giftee:` record, GH #204): never.
		const bringer =
			s.rosterSlots.some(
				(r) => r.accountId === caller && everBrought(r).includes(wishlistId)
			) || recordedGiftees(s, wishlistId).includes(caller);
		if (bringer) throw new Refusal('giftee');
		const off = claimsOffFor(s, wishlistId);
		if (off) throw new Refusal('claims-off', { why: off });
		const view = await proveList(wishlistId);
		if (!view || (view.role !== 'owner' && view.role !== 'admin')) {
			throw new Refusal('not-keeper');
		}
	}

	const planned = planSeeClaims(s, mine.slotId, wishlistId, on);
	if (!planned.ok) throw new Refusal(planned.reason);
	await run(ctx, planned.steps, exchangeId);

	const after = await load(ctx, exchangeId, opts);
	const line = after.rosterSlots.find((r) => r.slotId === mine.slotId);
	// Confirmed by reading back.
	if (
		!line ||
		line.accountId !== caller ||
		(line.seesClaims ?? []).includes(wishlistId) !== on
	) {
		throw new Refusal('busy');
	}
	// Grant or take back now; roster write-offs are left to a later
	// reconcile, as in `shareList`.
	const steps = plan(after, (ctx.now ?? (() => new Date()))()).filter(
		(st) => !(st.type === 'ensureItemFields' && st.entityId === after.roster.id)
	);
	await run(ctx, steps, exchangeId);
	// Claims went off for W in between: the opt-in stands, but grants
	// nothing; say so rather than report success.
	const offNow = on ? claimsOffFor(after, wishlistId) : null;
	if (offNow) throw new Refusal('claims-off', { why: offNow });
	return { exchangeId, wishlistId, seesClaims: on };
}

/**
 * Is this a Hush-managed entity rather than a person's list? The Exchange
 * List itself, anything the service owns (the roster, Claims, inboxes), or
 * a list whose description marks it as any Hush kind but a Wishlist.
 *
 * @param {import('./reconcile/snapshot.js').Snapshot} s
 * @param {string} listId
 * @param {import('./djibb/gateway.js').CallerView} view
 */
function hushManaged(s, listId, view) {
	if (listId === s.exchangeId) return true;
	if (view.ownerId === s.serviceAccountId) return true;
	return hushMarkerKinds(view.description).some((k) => k !== 'wishlist');
}
