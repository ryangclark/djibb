// @ts-check
/**
 * `visibleTo`: which derived ids a caller may hold, and what the service
 * vouches for in them, pure over a snapshot and the run's step results.
 *
 * - **Claims ids** exactly where the planner wants the caller on Claims(W)
 *   (`claimsAudiences`, the one rule for both): a live giver here, W brought
 *   by a live line and shared (S5's live rule), the caller not one of W's
 *   giftees nor anyone this roster ever brought W with (`Brought:`), nor
 *   anyone Claims(W)'s `Giftee:` record names from any Exchange, and
 *   not an owner or admin of W unless they opted in here (`Sees claims:`,
 *   GH #204); never a W filed under a Workspace, or whose rules weren't
 *   read. Keyed by the shared list a giver browses (the lens, when there
 *   is one; else W), with W beside it.
 * - **Following the run** (GH #208): the snapshot was read before the
 *   executor ran, so the last step this run took on the caller's role on
 *   Claims(W) decides: a grant that was skipped (`superseded`), or any
 *   `ensureAbsent` (planned, or taken back by the check after the write),
 *   hands out no id.
 * - **Mine** (GH #114, S7): for each Claims id handed out, the rows the
 *   caller wrote, from its audit log (`minesOf`). Only the caller's own,
 *   and only when this run read the log. Beside it (S8, GH #136),
 *   `myCounts`: each of those rows at the count the caller last wrote
 *   (`myCountsOf`), so their client tells their own Unclaim (a 0 they
 *   wrote: retracted) from someone else zeroing it (restored).
 * - **Signed** (S7): for each Claims id handed out, the rows the service
 *   vouches as signed (`signerOf`: its own `Signed:`, or a `Sign: now`
 *   row's author), made in this Exchange (`Exchange:`) by an account with
 *   a live place here, mapped to that place's slot id so the client shows
 *   the name everyone here knows. A forged `Signed:` never appears.
 * - **The caller's own inbox** id, and nobody else's (ADR 0005).
 *
 * Only entities the service owns: an id is handed out only after its
 * owner check passed, so a giver never writes a claim into an entity
 * someone else owns.
 */

import { claimsAudiences } from './plan.js';
import { liveRows, sharedListOf } from './view.js';
import { claimLedger, minesOf, myCountsOf, signerOf } from './integrity.js';
import { parseClaimRecord } from '$lib/records/claimRecord.js';

/**
 * @typedef {object} VisibleClaims
 * @property {string} claimsId Claims(W).
 * @property {string} wishlistId W, the master Wishlist (claims point at its items).
 */

/**
 * @typedef {object} Visible
 * @property {Record<string, VisibleClaims>} claims Keyed by the shared list.
 * @property {Record<string, string[]>} mine Claims id → the row ids the
 *   caller wrote there. Absent for a Claims whose log this run didn't read.
 * @property {Record<string, Record<string, number>>} myCounts Claims id →
 *   each row the caller wrote → the count they last wrote to it (0: they
 *   retracted it). Present exactly where `mine` is.
 * @property {Record<string, string[]>} known Claims id → every row id the
 *   log has a create for, sorted: what `mine` could have said anything
 *   about. A row the client wrote that isn't here hasn't reached djibb yet,
 *   so its device cache may still count it (`mineOf`). Givers read every
 *   row of Claims(W) anyway; this names nobody.
 * @property {Record<string, Record<string, string>>} signed Claims id →
 *   row id → the signer's slot id here.
 * @property {string | null} inbox
 */

/**
 * Was the caller's role on `claimsId` taken away, or a grant skipped, by
 * this run? The last result touching it decides.
 *
 * @param {import('./execute.js').StepResult[]} results
 * @param {string} claimsId
 * @param {string} caller
 */
function droppedByRun(results, claimsId, caller) {
	for (let i = results.length - 1; i >= 0; i--) {
		const { step, outcome } = results[i];
		if (step.type === 'ensureAbsent') {
			if (step.entityId === claimsId && step.accountId === caller) return true;
		} else if (
			step.type === 'ensureRole' &&
			step.grant === 'claims' &&
			step.entityId === claimsId &&
			step.accountId === caller
		) {
			return outcome === 'superseded';
		}
	}
	return false;
}

/**
 * @param {import('./snapshot.js').Snapshot} snapshot
 * @param {string} caller The caller's account id (from `whoIs`).
 * @param {import('./execute.js').StepResult[]} [results] What this run's
 *   executor did, in order (including the checks after the writes).
 * @returns {Visible}
 */
export function visibleTo(snapshot, caller, results = []) {
	const { claims, inboxes, serviceAccountId } = snapshot;
	const live = liveRows(snapshot);
	if (!live.some((r) => r.accountId === caller)) {
		return { claims: {}, mine: {}, myCounts: {}, known: {}, signed: {}, inbox: null };
	}

	/** @param {import('./snapshot.js').DerivedEntity | undefined} d */
	const owned = (d) =>
		d?.entity?.rules.authorized_accounts[serviceAccountId]?.role === 'owner'
			? d.id
			: null;

	/** Account → its live slot here, for naming a signer. */
	/** @type {Map<string, string>} */
	const slotOf = new Map();
	for (const r of live) if (r.accountId) slotOf.set(r.accountId, r.slotId);

	// One pass over the roster for every W (not one per line).
	const audiences = claimsAudiences(snapshot);
	/** @type {Record<string, VisibleClaims>} */
	const out = {};
	/** @type {Visible['mine']} */
	const mine = {};
	/** @type {Visible['myCounts']} */
	const myCounts = {};
	/** @type {Visible['known']} */
	const known = {};
	/** @type {Visible['signed']} */
	const signed = {};
	for (const r of live) {
		const list = sharedListOf(r);
		if (!r.wishlistId || !list) continue;
		if (!audiences.get(r.wishlistId)?.includes(caller)) continue;
		const c = claims[r.wishlistId];
		const id = owned(c);
		if (!id || droppedByRun(results, id, caller)) continue;
		out[list] = { claimsId: id, wishlistId: r.wishlistId };
		if (!c?.audited || !c.entity || id in mine) continue;
		const ledger = claimLedger(c.audit, serviceAccountId);
		mine[id] = minesOf(ledger, caller);
		myCounts[id] = myCountsOf(ledger, caller);
		known[id] = [...ledger.keys()].sort();
		/** @type {Record<string, string>} */
		const names = {};
		for (const item of c.entity.items) {
			const signer = signerOf(item, ledger);
			const slot = signer ? slotOf.get(signer) : undefined;
			if (!slot) continue;
			if (parseClaimRecord(item.description).exchangeId !== snapshot.exchangeId)
				continue;
			names[item.id] = slot;
		}
		signed[id] = names;
	}

	return {
		claims: out,
		mine,
		myCounts,
		known,
		signed,
		inbox: owned(inboxes[caller])
	};
}
