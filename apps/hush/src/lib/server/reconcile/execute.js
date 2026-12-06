// @ts-check
/**
 * The executor: applies a plan's steps through the gateway, in order, each
 * safe to repeat (ADR 0006).
 *
 * Role steps are deltas: read the rules, change one account's row, write
 * the whole set back with `expected` set to what was read. djibb's
 * `setListAuthRules` replaces the rule set whole and humans edit the same
 * lists, so a write without `expected` could clobber a concurrent change.
 * A write that lost the race writes nothing, so the executor rereads and
 * goes again until a read shows the delta (see `applyRoleDelta`).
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
import { GRANTABLE_ROLES, ROLE_MODES, roleRank } from './steps.js';

/** @typedef {import('./steps.js').Step} Step */
/** @typedef {import('../djibb/gateway.js').DjibbGateway} DjibbGateway */
/** @typedef {import('../djibb/gateway.js').AuthorizationRules} AuthorizationRules */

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
			return applyRoleDelta(gateway, step, opts.maxAttempts, (rules) => {
				const current = rules.authorized_accounts[step.accountId]?.role;
				if (current === step.role) return null;
				if (
					step.mode === 'atLeast' &&
					roleRank(current) >= roleRank(step.role)
				) {
					return null;
				}
				return {
					...rules,
					authorized_accounts: {
						...rules.authorized_accounts,
						[step.accountId]: { role: step.role }
					}
				};
			});
		}

		case 'ensureAbsent':
			return applyRoleDelta(gateway, step, opts.maxAttempts, (rules) => {
				if (!(step.accountId in rules.authorized_accounts)) return null;
				const { [step.accountId]: _gone, ...rest } = rules.authorized_accounts;
				return { ...rules, authorized_accounts: rest };
			});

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
 * Read the rules; if the delta already holds, stop. Otherwise apply
 * `change`, write with `expected`, and read again. `change` returns `null`
 * when the rules are already as wanted. It runs on every read, so a step's
 * mode is resolved against the current rules each time, not the snapshot.
 *
 * The outcome is `changed` only when the final read shows the account's
 * row as this executor wrote it; a race resolved by someone else's write
 * (say a human promoted the account above an `atLeast` target) is
 * `unchanged`.
 *
 * The loop ends on a read, not on the write's answer, because djibb does
 * not report a CAS miss to an HTTP pusher: a `stale` `setListAuthRules` is
 * acked as a success and writes nothing. So a write is only known to have
 * landed when a later read shows the delta. (If djibb starts reporting
 * `stale`, that is caught and looped on too.)
 *
 * Never touches the owner's row: changing it would replace or remove the
 * owner (never-do #3, GH #127), so it is refused before anything is sent.
 *
 * @param {DjibbGateway} gateway
 * @param {import('./steps.js').EnsureRoleStep | import('./steps.js').EnsureAbsentStep} step
 * @param {number} maxAttempts Writes before giving up as `conflict`.
 * @param {(rules: AuthorizationRules) => AuthorizationRules | null} change
 * @returns {Promise<'changed' | 'unchanged'>}
 */
async function applyRoleDelta(gateway, step, maxAttempts, change) {
	/** @type {AuthorizationRules | null} */
	let written = null;
	for (let writes = 0; ; writes++) {
		const entity = await gateway.readEntity(step.entityId);
		if (!entity)
			throw new StepError('missing', step, `${step.entityId} is not readable`);
		const rules = entity.rules;
		const next = change(rules);
		if (!next) {
			const mine =
				written !== null &&
				JSON.stringify(rules.authorized_accounts[step.accountId]) ===
					JSON.stringify(written.authorized_accounts[step.accountId]);
			return mine ? 'changed' : 'unchanged';
		}
		// Checked after `change`, so `atLeast` on an owner is a no-op, while
		// `exact` or `ensureAbsent` on one is refused.
		if (rules.authorized_accounts[step.accountId]?.role === 'owner') {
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
				`rules still moving after ${writes} writes`
			);
		}
		written = next;
		try {
			await gateway.apply(step.entityId, [
				{
					name: 'setListAuthRules',
					args: {
						listId: step.entityId,
						authorization_rules: next,
						// Exactly what was read, untouched: djibb compares
						// the whole object as JSON.
						expected: { authorization_rules: rules }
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
