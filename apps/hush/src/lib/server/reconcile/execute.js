// @ts-check
/**
 * The executor: applies a plan's steps through the gateway, in order, each
 * safe to repeat (ADR 0006).
 *
 * Role steps are per-member deltas: read the member's current role, then
 * send `changeMemberRole` or `removeMember` for that one member, with
 * `expectedRole` set to what was read (djibb #164). A change to any other
 * member can't be overwritten, because the write never carries the rest of
 * the rule set. A change to the same member makes the write `stale`: it
 * writes nothing, and the executor rereads and resolves the step again
 * (see `applyMemberDelta`).
 *
 * Runs stop at the first failing step and throw `ExecuteError` with what
 * was done so far. Every step is idempotent, so the next reconcile picks up
 * where this one stopped.
 */

import {
	OwnerCheckError,
	PushRefusedError,
	GatewayError,
	canonicalQuantity,
	sameQuantity
} from '../djibb/gateway.js';
import { roleAtLeast } from '@djibb/protocol/auth/rules';
import { GRANT_KINDS, GRANTABLE_ROLES, ROLE_MODES } from './steps.js';
import {
	formatClaimsHeader,
	parseClaimsHeader
} from '$lib/records/claimsHeader.js';

/** @typedef {import('./steps.js').Step} Step */
/** @typedef {import('../djibb/gateway.js').DjibbGateway} DjibbGateway */
/** @typedef {import('@djibb/protocol/auth/rules').AccountRole} AccountRole */

/**
 * - `changed`: the step wrote something.
 * - `unchanged`: the state was already as the step wants.
 * - `superseded`: the item moved since the step was planned (a giver's
 *   claim, a human's edit), so the step wrote nothing and leaves it to the
 *   next reconcile.
 * - `sent`: `createOwned` (confirmed by its owner check, but it can't tell
 *   a new entity from an existing one) and notices (no write yet).
 *
 * Every step that writes confirms by reading back: `changed` and
 * `unchanged` mean a read showed the intended state. An acked write is
 * never taken on trust, because a refusal can be lost (see `unconfirmed`).
 *
 * @typedef {{ step: Step, outcome: 'changed' | 'unchanged' | 'superseded' | 'sent' }} StepResult
 */

/**
 * Why a step failed, in the executor's terms:
 *
 * - `ownerCheck`: a derived entity is owned by someone else. An alert.
 * - `guard`: the step would break the never-do list; refused before sending.
 * - `forbidden`: djibb refused for the service's role (`auth`).
 * - `missing`: the entity or item isn't there, or the service can't read it (`gone`, 404).
 * - `refused`: djibb refused for another reason (`precondition`, `skipped`).
 * - `conflict`: still `stale` after every retry.
 * - `transport`: djibb couldn't be reached or answered an unexpected error.
 * - `unconfirmed`: djibb acked the write but a read-back doesn't show it.
 *   A refusal can be lost: the HTTP adapter retries a push with the same
 *   client after a network fault or 5xx, and if the first attempt had
 *   committed as a refusal, djibb acks the retry as already processed.
 * - `corrupt`: djibb found the entity's stored rules already broken
 *   (`corrupt_rules`). An alert, like `ownerCheck`.
 *
 * Refusals carrying a djibb reason code keep it on `StepError.reason`.
 *
 * @typedef {'ownerCheck' | 'guard' | 'forbidden' | 'missing' | 'refused' | 'conflict' | 'transport' | 'corrupt' | 'unconfirmed'} StepErrorCode
 */

export class StepError extends Error {
	/**
	 * @param {StepErrorCode} code
	 * @param {Step} step
	 * @param {string} message
	 * @param {unknown} [cause]
	 * @param {string} [reason] djibb's refusal reason code, when it gave one.
	 */
	constructor(code, step, message, cause, reason) {
		super(`${step.type}: ${message}`, { cause });
		this.name = 'StepError';
		this.code = code;
		this.step = step;
		this.reason = reason;
	}
}

export class ExecuteError extends Error {
	/**
	 * @param {StepResult[]} done
	 * @param {StepError} failure
	 */
	constructor(done, failure) {
		super(
			`reconcile stopped after ${done.length} step(s): ${failure.message}`,
			{ cause: failure }
		);
		this.name = 'ExecuteError';
		this.done = done;
		this.failure = failure;
	}
}

/**
 * Map a gateway failure into a `StepError`.
 *
 * @param {Step} step
 * @param {unknown} err
 * @returns {StepError}
 */
export function toStepError(step, err) {
	if (err instanceof StepError) return err;
	if (err instanceof OwnerCheckError) {
		return new StepError('ownerCheck', step, err.message, err);
	}
	if (err instanceof PushRefusedError) {
		const { status, reason } = err.refusals[0] ?? {};
		const code = reason ? REFUSAL_REASONS[reason] : undefined;
		const fallback =
			status === 'auth'
				? 'forbidden'
				: status === 'gone'
					? 'missing'
					: status === 'stale'
						? 'conflict'
						: 'refused';
		return new StepError(
			code ?? fallback,
			step,
			`refused (${status}${reason ? `/${reason}` : ''}): ${err.message}`,
			err,
			reason
		);
	}
	if (err instanceof GatewayError) {
		const code =
			err.code === 'notFound'
				? 'missing'
				: err.code === 'forbidden'
					? 'forbidden'
					: err.code === 'refusedLocally'
						? 'guard'
						: 'transport';
		return new StepError(code, step, err.message, err);
	}
	return new StepError(
		'transport',
		step,
		String(/** @type {any} */ (err)?.message ?? err),
		err
	);
}

/**
 * djibb's permanent refusal reasons (#164), in the executor's terms. All
 * are final: the executor never retries them.
 *
 * - `owner_protected` (`auth`): a non-owner touched the owner. The
 *   executor's own guard should have stopped it first.
 * - `last_owner` (`precondition`): demoting or removing the only owner.
 * - `single_owner` (`precondition`): the write would make two owners.
 * - `corrupt_rules` (`precondition`): the stored rules have two owners and
 *   the write would leave them so. Server-side corruption, an alert.
 *
 * @type {Record<string, StepErrorCode>}
 */
const REFUSAL_REASONS = {
	owner_protected: 'guard',
	last_owner: 'guard',
	single_owner: 'guard',
	corrupt_rules: 'corrupt'
};

/** @param {unknown} err */
const isStale = (err) =>
	err instanceof PushRefusedError &&
	err.refusals.some((r) => r.status === 'stale');

/**
 * @typedef {object} ExecuteOptions
 * @property {(step: import('./steps.js').EnsureNoticeStep) => Promise<void>} [onNotice]
 *   Where notices go. v1 delivers in-app only, so the default does nothing;
 *   a future channel (email, push) plugs in here and still gets only the
 *   content-free step.
 * @property {number} [maxAttempts] Reads-and-writes per role delta before
 *   giving up as `conflict`. Default 5.
 * @property {() => Date} [now]
 * @property {(step: import('./steps.js').EnsureRoleStep) => Promise<boolean>} [premise]
 *   Asked just before each `ensureRole` is applied: does the reason it was
 *   planned still hold, as djibb reads now? `false` skips it as
 *   `superseded`. Plans are made from a snapshot and reconciles aren't
 *   serialized, so a grant planned before an unshare could otherwise land
 *   after the revokes were written off. Default: always holds.
 * @property {(wishlistId: string) => Promise<string[]>} [claimsIds]
 *   Claims(W)'s derived id under every key version (`ids.acrossVersions`).
 *   An `ensureGiftees` writes only to one of these, for the W it names; the
 *   executor holds no keyring, so without this it refuses every one.
 */

/**
 * Apply `steps` in order.
 *
 * @param {DjibbGateway} gateway
 * @param {Step[]} steps
 * @param {ExecuteOptions} [opts]
 * @returns {Promise<StepResult[]>}
 */
export async function execute(gateway, steps, opts = {}) {
	const {
		onNotice = async () => {},
		maxAttempts = 5,
		now = () => new Date(),
		premise = async () => true,
		claimsIds = async () => []
	} = opts;
	/** @type {StepResult[]} */
	const done = [];
	for (const step of steps) {
		try {
			done.push({
				step,
				outcome:
					step.type === 'ensureRole' && !(await premise(step))
						? 'superseded'
						: await applyStep(gateway, step, {
								onNotice,
								maxAttempts,
								now,
								premise,
								claimsIds
							})
			});
		} catch (err) {
			throw new ExecuteError(done, toStepError(step, err));
		}
	}
	return done;
}

/**
 * @param {DjibbGateway} gateway
 * @param {Step} step
 * @param {Required<ExecuteOptions>} opts
 * @returns {Promise<StepResult['outcome']>}
 */
async function applyStep(gateway, step, opts) {
	switch (step.type) {
		case 'createOwned':
			await gateway.createOwned(step.entityId, step.init, {
				olderIds: step.olderIds
			});
			return 'sent';

		case 'ensureRole': {
			if (!GRANTABLE_ROLES.includes(step.role)) {
				throw new StepError(
					'guard',
					step,
					`the service never grants ${step.role}`
				);
			}
			if (!ROLE_MODES.includes(step.mode)) {
				// No implicit default: every ensureRole states exact or atLeast.
				throw new StepError(
					'guard',
					step,
					`ensureRole needs a mode (exact | atLeast), got ${step.mode}`
				);
			}
			if (!GRANT_KINDS.includes(step.grant)) {
				// Nor a default kind: the premise is chosen by it (GH #199).
				throw new StepError(
					'guard',
					step,
					`ensureRole needs a grant kind (${GRANT_KINDS.join(' | ')}), got ${step.grant}`
				);
			}
			if (
				step.grant === 'claims' &&
				(step.role !== 'checker' || step.mode !== 'exact' || !step.wishlistId)
			) {
				// Givers on Claims are narrowed checkers and nothing else
				// (Hush ADR 0003), set exactly on the service's own entity.
				throw new StepError(
					'guard',
					step,
					'a Claims grant is `checker`, `exact`, and names its Wishlist'
				);
			}
			// Resolved against each read, including every re-read after a
			// lost race, so a human's promotion in between is never undone.
			return applyMemberDelta(gateway, step, opts.maxAttempts, (current) => {
				if (current === step.role) return null;
				if (step.mode === 'atLeast' && roleAtLeast(current, step.role))
					return null;
				return {
					target: step.role,
					mutation: {
						name: 'changeMemberRole',
						args: {
							listId: step.entityId,
							targetAccountId: step.accountId,
							role: step.role,
							expectedRole: current
						}
					}
				};
			});
		}

		case 'ensureAbsent':
			if (step.onlyIf !== undefined && !GRANTABLE_ROLES.includes(step.onlyIf)) {
				throw new StepError(
					'guard',
					step,
					`ensureAbsent onlyIf must be a role the service grants, got ${step.onlyIf}`
				);
			}
			// `onlyIf` is resolved against each read too: a promotion that
			// lands between reads makes the step a quiet no-op.
			return applyMemberDelta(gateway, step, opts.maxAttempts, (current) =>
				current === null ||
				(step.onlyIf !== undefined && current !== step.onlyIf)
					? null
					: {
							target: null,
							mutation: {
								name: 'removeMember',
								args: {
									listId: step.entityId,
									targetAccountId: step.accountId,
									expectedRole: current
								}
							}
						}
			);

		case 'ensureItem': {
			const ts = opts.now().toISOString();
			const { item } = step;
			if (await liveItem(gateway, step, item.id)) return 'unchanged';
			await gateway.apply(step.entityId, [
				{
					name: 'createListItem',
					args: {
						item: {
							type: 'item',
							id: item.id,
							name: item.name,
							description: item.description,
							parent_element_ref: item.parentId,
							references_entity_id: item.referencesEntityId,
							// Stored in djibb's canonical key order, so a
							// later `expected` built from a read matches it.
							value: canonicalQuantity(item.value),
							time_created: ts,
							time_updated: ts,
							time_deleted: null,
							version: 0
						}
					}
				}
			]);
			if (!(await liveItem(gateway, step, item.id))) {
				throw new StepError(
					'unconfirmed',
					step,
					`${item.id} is not there after the write: djibb refused it (a ` +
						'refusal can be lost when a push is retried), or an archived ' +
						'item already holds the id'
				);
			}
			return 'changed';
		}

		case 'ensureItemFields': {
			const keys = Object.keys(step.fields).sort();
			const planned = Object.keys(step.plannedFrom ?? {}).sort();
			if (
				keys.length === 0 ||
				JSON.stringify(keys) !== JSON.stringify(planned)
			) {
				throw new StepError(
					'guard',
					step,
					'plannedFrom must hold the planned values of exactly the fields being set'
				);
			}
			const wire = (/** @type {import('./steps.js').ItemFields} */ f) => {
				/** @type {Record<string, unknown>} */
				const out = {};
				if (f.name !== undefined) out.name = f.name;
				if (f.description !== undefined) out.description = f.description;
				if (f.referencesEntityId !== undefined) {
					out.references_entity_id = f.referencesEntityId;
				}
				return out;
			};
			/** @param {import('../djibb/gateway.js').ItemRow} item @param {import('./steps.js').ItemFields} f */
			const holds = (item, f) =>
				(f.name === undefined || item.name === f.name) &&
				(f.description === undefined || item.description === f.description) &&
				(f.referencesEntityId === undefined ||
					item.referencesEntityId === f.referencesEntityId);
			return applyItemDelta(gateway, step, opts.maxAttempts, {
				wanted: (item) => holds(item, step.fields),
				planned: (item) => holds(item, step.plannedFrom),
				write: () => ({
					name: 'setItemFields',
					args: {
						id: step.itemId,
						fields: wire(step.fields),
						expected: wire(step.plannedFrom)
					}
				})
			});
		}

		case 'ensureItemQuantity':
			return applyItemDelta(gateway, step, opts.maxAttempts, {
				wanted: (item) => sameQuantity(item.value, step.value),
				planned: (item) => sameQuantity(item.value, step.plannedFrom),
				write: (item) => ({
					name: 'setItemQuantity',
					args: {
						itemId: step.itemId,
						quantity: canonicalQuantity(step.value),
						// The value as read (canonical key order), which equals
						// the planned value: `planned` held.
						expected: { quantity: canonicalQuantity(item.value) }
					}
				})
			});

		case 'ensureArchived':
			if (!(await liveItem(gateway, step, step.itemId))) return 'unchanged';
			await gateway.apply(step.entityId, [
				{ name: 'archiveListItem', args: { id: step.itemId } }
			]);
			if (await liveItem(gateway, step, step.itemId)) {
				throw new StepError(
					'unconfirmed',
					step,
					`${step.itemId} is still live after the write: djibb refused it ` +
						'(a refusal can be lost when a push is retried)'
				);
			}
			return 'changed';

		case 'ensureNotice':
			await opts.onNotice(step);
			return 'sent';

		case 'ensureGiftees':
			// The target must be the derived Claims id of the W the header
			// names: the service's one `setDescription` never lands anywhere
			// else, whatever a plan says.
			if (!(await opts.claimsIds(step.wishlistId)).includes(step.entityId)) {
				throw new StepError(
					'guard',
					step,
					`${step.entityId} isn't the derived Claims id of ${step.wishlistId}`
				);
			}
			return applyGiftees(gateway, step, opts.maxAttempts);

		default:
			return unreachable(step);
	}
}

/**
 * Is the item live (present, not archived) as the service reads it?
 *
 * @param {DjibbGateway} gateway
 * @param {Step & { entityId: string }} step
 * @param {string} itemId
 */
async function liveItem(gateway, step, itemId) {
	const entity = await gateway.readEntity(step.entityId);
	if (!entity)
		throw new StepError('missing', step, `${step.entityId} is not readable`);
	return entity.items.some((i) => i.id === itemId);
}

/**
 * One item's compare-and-set write. Read the item; stop if it already holds
 * what the step wants; stop as `superseded` if it no longer holds what the
 * step was planned from (a giver or a human moved it since the snapshot:
 * never overwrite that, let the next reconcile plan again). Otherwise write
 * with `expected` set to the planned values, and read again.
 *
 * As with roles, the loop ends on a read: djibb acks a missed `expected` as
 * a success over HTTP. A write that never lands while the item still reads
 * as planned means djibb's stored JSON differs from the read in key order
 * (its `expected` compares the stored string), which only a row written
 * outside djibb's mutator path can be; that ends as `conflict`.
 *
 * @param {DjibbGateway} gateway
 * @param {import('./steps.js').EnsureItemFieldsStep | import('./steps.js').EnsureItemQuantityStep} step
 * @param {number} maxAttempts Writes before giving up as `conflict`.
 * @param {{
 *   wanted: (item: import('../djibb/gateway.js').ItemRow) => boolean,
 *   planned: (item: import('../djibb/gateway.js').ItemRow) => boolean,
 *   write: (item: import('../djibb/gateway.js').ItemRow) => import('../djibb/gateway.js').Mutation
 * }} delta
 * @returns {Promise<'changed' | 'unchanged' | 'superseded'>}
 */
async function applyItemDelta(gateway, step, maxAttempts, delta) {
	for (let writes = 0; ; writes++) {
		const entity = await gateway.readEntity(step.entityId);
		if (!entity) {
			throw new StepError('missing', step, `${step.entityId} is not readable`);
		}
		const item = entity.items.find((i) => i.id === step.itemId);
		if (!item)
			throw new StepError('missing', step, `${step.itemId} is not there`);
		if (delta.wanted(item)) return writes === 0 ? 'unchanged' : 'changed';
		if (!delta.planned(item)) return 'superseded';
		if (writes >= maxAttempts) {
			throw new StepError(
				'conflict',
				step,
				`the write never landed though ${step.itemId} still reads as planned: ` +
					"djibb's stored JSON likely differs from the read in key order"
			);
		}
		try {
			await gateway.apply(step.entityId, [delta.write(item)]);
		} catch (err) {
			if (!isStale(err)) throw err;
		}
	}
}

/**
 * One member's role delta. Read the member's current role; `resolve`
 * returns `null` when the step already holds, or the per-member write that
 * makes it hold, sent with `expectedRole: current`. Then read again.
 *
 * `resolve` runs on every read, so the step's mode is resolved against the
 * current rules each time, never the snapshot. The loop ends on a read,
 * not on the write's answer, because djibb does not report a `stale`
 * precondition to an HTTP pusher (GH #160, #161): the write is acked as a
 * success and changes nothing. (A reported `stale` is caught and looped on
 * too.)
 *
 * The outcome is `changed` only when the final read shows the member as
 * this executor set them; a race settled by someone else's write (say a
 * human promoted the account above an `atLeast` target) is `unchanged`.
 *
 * Never touches the owner's row (never-do #3, GH #127). Checked after
 * `resolve`, so `atLeast` on an owner is a quiet no-op while `exact` or
 * `ensureAbsent` on one is refused before anything is sent.
 *
 * @param {DjibbGateway} gateway
 * @param {import('./steps.js').EnsureRoleStep | import('./steps.js').EnsureAbsentStep} step
 * @param {number} maxAttempts Writes before giving up as `conflict`.
 * @param {(current: AccountRole | null) => { target: AccountRole | null, mutation: import('../djibb/gateway.js').Mutation } | null} resolve
 * @returns {Promise<'changed' | 'unchanged'>}
 */
async function applyMemberDelta(gateway, step, maxAttempts, resolve) {
	/** @type {{ target: AccountRole | null } | null} */
	let written = null;
	for (let writes = 0; ; writes++) {
		const entity = await gateway.readEntity(step.entityId);
		if (!entity) {
			throw new StepError('missing', step, `${step.entityId} is not readable`);
		}
		const current =
			entity.rules.authorized_accounts[step.accountId]?.role ?? null;
		const write = resolve(current);
		if (!write) {
			return written !== null && written.target === current
				? 'changed'
				: 'unchanged';
		}
		if (current === 'owner') {
			throw new StepError(
				'guard',
				step,
				`${step.accountId} owns ${step.entityId}`
			);
		}
		if (writes >= maxAttempts) {
			throw new StepError(
				'conflict',
				step,
				`member still moving after ${writes} writes`
			);
		}
		written = { target: write.target };
		try {
			await gateway.apply(step.entityId, [write.mutation]);
		} catch (err) {
			if (isStale(err)) continue;
			// Every refusal is permanent (djibb #164): never retried.
			throw err;
		}
	}
}

/**
 * Merge giftees into Claims(W)'s `Giftee:` record (GH #204). Read, add what
 * is missing to what was read, write with `expected` set to the
 * description as read, and read again: a giftee another reconcile added
 * meanwhile makes the write `stale` (or a silent no-op over HTTP), and the
 * next read merges it in. Nothing is ever removed.
 *
 * @param {DjibbGateway} gateway
 * @param {import('./steps.js').EnsureGifteesStep} step
 * @param {number} maxAttempts
 * @returns {Promise<'changed' | 'unchanged'>}
 */
async function applyGiftees(gateway, step, maxAttempts) {
	for (let writes = 0; ; writes++) {
		const entity = await gateway.readEntity(step.entityId);
		if (!entity) {
			throw new StepError('missing', step, `${step.entityId} is not readable`);
		}
		const header = parseClaimsHeader(entity.description);
		if (header.wishlistId !== step.wishlistId) {
			throw new StepError(
				'guard',
				step,
				`${step.entityId} isn't the Claims of ${step.wishlistId}`
			);
		}
		const missing = step.accounts.filter((a) => !header.giftees.includes(a));
		if (missing.length === 0) return writes === 0 ? 'unchanged' : 'changed';
		if (writes >= maxAttempts) {
			throw new StepError('conflict', step, 'the giftee record kept moving');
		}
		try {
			await gateway.apply(step.entityId, [
				{
					name: 'setDescription',
					args: {
						listId: step.entityId,
						description: formatClaimsHeader({
							wishlistId: step.wishlistId,
							giftees: [...header.giftees, ...missing]
						}),
						expected: { description: entity.description }
					}
				}
			]);
		} catch (err) {
			if (!isStale(err)) throw err;
		}
	}
}

/**
 * @param {never} step
 * @returns {never}
 */
function unreachable(step) {
	throw new Error(`unhandled step ${JSON.stringify(step)}`);
}
