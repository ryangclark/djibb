// @ts-check
/**
 * The repair runner (S7, review of #212): applies the integrity steps
 * (`integrity.js`) apart from the role steps, after them, and never fails
 * the reconcile that asked.
 *
 * - **Isolated.** Each Claims entity's repairs run in their own try/catch.
 *   A refusal, a transport error or a bug is logged and reported as
 *   `failed`; the reconcile's answer and its role steps are unaffected.
 * - **Batched.** Per entity: one read, one push carrying every write still
 *   wanted (each with its own `expected`, so djibb applies or skips each on
 *   its own), one read back. Outcomes come from that read, never the ack.
 * - **Restores are re-checked.** Just before the push, a restore reads the
 *   newest audit page (one subrequest per entity) and is skipped if its
 *   row's author wrote to the row after the log the plan saw (`seenSeq`),
 *   or if that page doesn't reach back far enough to tell. So an author's
 *   own write, even one setting the very value the restore planned from,
 *   is never undone.
 */

import {
	PushRefusedError,
	canonicalQuantity,
	sameQuantity
} from '../djibb/gateway.js';

/** @typedef {import('./steps.js').EnsureItemFieldsStep | import('./steps.js').EnsureItemQuantityStep} RepairStep */

/**
 * @typedef {{ step: RepairStep, outcome: 'changed' | 'unchanged' | 'superseded' | 'failed' }} RepairResult
 */

/**
 * @param {RepairStep} step
 * @param {import('../djibb/gateway.js').ItemRow} item
 */
function wanted(step, item) {
	return step.type === 'ensureItemQuantity'
		? sameQuantity(item.value, step.value)
		: item.description === step.fields.description;
}

/**
 * @param {RepairStep} step
 * @param {import('../djibb/gateway.js').ItemRow} item
 */
function planned(step, item) {
	return step.type === 'ensureItemQuantity'
		? sameQuantity(item.value, step.plannedFrom)
		: item.description === step.plannedFrom.description;
}

/**
 * @param {RepairStep} step
 * @param {import('../djibb/gateway.js').ItemRow} item
 * @returns {import('../djibb/gateway.js').Mutation}
 */
function write(step, item) {
	if (step.type === 'ensureItemQuantity') {
		return {
			name: 'setItemQuantity',
			args: {
				itemId: step.itemId,
				quantity: canonicalQuantity(step.value),
				expected: { quantity: canonicalQuantity(item.value) }
			}
		};
	}
	return {
		name: 'setItemFields',
		args: {
			id: step.itemId,
			fields: { description: step.fields.description },
			expected: { description: item.description }
		}
	};
}

/**
 * Did the restore's author write to its row after the log the plan saw?
 * `true` too when the newest page can't tell (it doesn't reach back past
 * `seenSeq`), or wasn't read: a restore is skipped whenever in doubt.
 *
 * @param {import('../djibb/gateway.js').AuditEntry[] | null} newest Newest first.
 * @param {import('./steps.js').EnsureItemQuantityStep} step
 */
function authorMovedSince(newest, step) {
	if (!step.restore) return false;
	if (!newest) return true;
	const { author, seenSeq } = step.restore;
	// The page reaches back to what the plan saw only if it holds an entry
	// at or before `seenSeq` (seqs needn't be contiguous); a page of nothing
	// but newer entries may have missed some.
	if (!newest.some((e) => e.seq <= seenSeq)) return true;
	return newest.some((e) => {
		if (e.seq <= seenSeq || e.status !== 'succeeded' || e.accountId !== author)
			return false;
		const a = /** @type {Record<string, any>} */ (e.args ?? {});
		return a.itemId === step.itemId || a.id === step.itemId || a.item?.id === step.itemId;
	});
}

/**
 * Apply repair steps, grouped by entity. Never throws.
 *
 * @param {import('../djibb/gateway.js').DjibbGateway} gateway
 * @param {import('./steps.js').Step[]} steps Only `ensureItemFields` and
 *   `ensureItemQuantity` (anything else is reported `failed`).
 * @param {{ log?: (msg: string, detail: Record<string, unknown>) => void }} [opts]
 * @returns {Promise<RepairResult[]>}
 */
export async function repair(gateway, steps, opts = {}) {
	const log = opts.log ?? ((msg, detail) => console.error(msg, detail));
	/** @type {RepairResult[]} */
	const out = [];
	/** @type {Map<string, RepairStep[]>} */
	const byEntity = new Map();
	for (const st of steps) {
		if (st.type !== 'ensureItemFields' && st.type !== 'ensureItemQuantity') {
			log('hush: a non-repair step reached the repair runner', { type: st.type });
			continue;
		}
		const list = byEntity.get(st.entityId) ?? [];
		list.push(st);
		byEntity.set(st.entityId, list);
	}

	for (const [entityId, group] of byEntity) {
		/** @type {Map<RepairStep, RepairResult['outcome']>} */
		const outcome = new Map();
		try {
			const entity = await gateway.readEntity(entityId);
			if (!entity) throw new Error(`${entityId} is not readable`);
			const newest = group.some((st) => st.type === 'ensureItemQuantity' && st.restore)
				? await gateway.readRecentAudit(entityId).catch(() => null)
				: null;
			/** @type {import('../djibb/gateway.js').Mutation[]} */
			const mutations = [];
			/** @type {RepairStep[]} */
			const sent = [];
			for (const st of group) {
				const item = entity.items.find((i) => i.id === st.itemId);
				if (!item) outcome.set(st, 'superseded');
				else if (wanted(st, item)) outcome.set(st, 'unchanged');
				else if (!planned(st, item)) outcome.set(st, 'superseded');
				else if (st.type === 'ensureItemQuantity' && authorMovedSince(newest, st))
					outcome.set(st, 'superseded');
				else {
					mutations.push(write(st, item));
					sent.push(st);
				}
			}
			if (mutations.length) {
				try {
					await gateway.apply(entityId, mutations);
				} catch (err) {
					// djibb skip-and-acks a refused mutation and runs the rest;
					// the read below says which landed.
					if (!(err instanceof PushRefusedError)) throw err;
					log('hush: djibb refused part of a Claims repair', {
						claimsId: entityId,
						refusals: err.refusals.map((r) => `${r.status}${r.reason ? `/${r.reason}` : ''}`)
					});
				}
				const after = await gateway.readEntity(entityId);
				for (const st of sent) {
					const item = after?.items.find((i) => i.id === st.itemId);
					outcome.set(
						st,
						!item
							? 'superseded'
							: wanted(st, item)
								? 'changed'
								: planned(st, item)
									? 'failed'
									: 'superseded'
					);
				}
			}
		} catch (err) {
			log('hush: a Claims repair failed; the next reconcile tries again', {
				claimsId: entityId,
				error: String(/** @type {any} */ (err)?.message ?? err)
			});
		}
		for (const st of group) out.push({ step: st, outcome: outcome.get(st) ?? 'failed' });
	}
	return out;
}
