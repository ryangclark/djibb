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
	GatewayError
} from '../djibb/gateway.js';
import { roleAtLeast } from '@djibb/protocol/auth/rules';
import { GRANTABLE_ROLES, ROLE_MODES } from './steps.js';

/** @typedef {import('./steps.js').Step} Step */
/** @typedef {import('../djibb/gateway.js').DjibbGateway} DjibbGateway */
/** @typedef {import('@djibb/protocol/auth/rules').AccountRole} AccountRole */

/**
 * - `changed`: the step wrote something.
 * - `unchanged`: the state was already as the step wants.
 * - `sent`: written without a read first, idempotent on djibb's side
 *   (item steps, `createOwned`, notices), so it can't tell whether anything
 *   changed. djibb acks a write to a missing item as a success, so `sent`
 *   doesn't promise the item exists; the planner works from the snapshot.
 *
 * @typedef {{ step: Step, outcome: 'changed' | 'unchanged' | 'sent' }} StepResult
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
 *
 * @typedef {'ownerCheck' | 'guard' | 'forbidden' | 'missing' | 'refused' | 'conflict' | 'transport'} StepErrorCode
 */

export class StepError extends Error {
	/**
	 * @param {StepErrorCode} code
	 * @param {Step} step
	 * @param {string} message
	 * @param {unknown} [cause]
	 */
	constructor(code, step, message, cause) {
		super(`${step.type}: ${message}`, { cause });
		this.name = 'StepError';
		this.code = code;
		this.step = step;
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
	if (err instanceof OwnerCheckError)
		return new StepError('ownerCheck', step, err.message, err);
	if (err instanceof PushRefusedError) {
		const status = err.refusals[0]?.status;
		const code =
			status === 'auth'
				? 'forbidden'
				: status === 'gone'
					? 'missing'
					: status === 'stale'
						? 'conflict'
						: 'refused';
		return new StepError(
			code,
			step,
			`refused (${status}): ${err.message}`,
			err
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
		now = () => new Date()
	} = opts;
	/** @type {StepResult[]} */
	const done = [];
	for (const step of steps) {
		try {
			done.push({
				step,
				outcome: await applyStep(gateway, step, { onNotice, maxAttempts, now })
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
			return applyMemberDelta(gateway, step, opts.maxAttempts, (current) =>
				current === null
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
							value: item.value,
							time_created: ts,
							time_updated: ts,
							time_deleted: null,
							version: 0
						}
					}
				}
			]);
			return 'sent';
		}

		case 'ensureItemFields': {
			/** @type {Record<string, unknown>} */
			const fields = {};
			if (step.fields.name !== undefined) fields.name = step.fields.name;
			if (step.fields.description !== undefined)
				fields.description = step.fields.description;
			if (step.fields.referencesEntityId !== undefined) {
				fields.references_entity_id = step.fields.referencesEntityId;
			}
			await gateway.apply(step.entityId, [
				{ name: 'setItemFields', args: { id: step.itemId, fields } }
			]);
			return 'sent';
		}

		case 'ensureItemQuantity':
			await gateway.apply(step.entityId, [
				{
					name: 'setItemQuantity',
					args: { itemId: step.itemId, quantity: step.value }
				}
			]);
			return 'sent';

		case 'ensureArchived':
			await gateway.apply(step.entityId, [
				{ name: 'archiveListItem', args: { id: step.itemId } }
			]);
			return 'sent';

		case 'ensureNotice':
			await opts.onNotice(step);
			return 'sent';

		default:
			return unreachable(step);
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
