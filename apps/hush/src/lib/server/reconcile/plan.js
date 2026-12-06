// @ts-check
/**
 * The planner: pure over a snapshot (ADR 0006). Same snapshot, same plan.
 * It reads nothing and writes nothing; `loadSnapshot` did the reading and
 * `execute` does the writing.
 *
 * S2 ships the frame with no cases. Later slices add them here, each
 * returning steps from the closed union in `steps.js`:
 *
 * - S3 (Claims): `createOwned` Claims(W), `ensureRole` checker (`exact`) for givers,
 *   `ensureAbsent` for giftees and departed givers, count repair
 *   (`ensureItemQuantity`) and `Signed:` removal (`ensureItemFields`) from
 *   the audit log.
 * - S4 (open Exchange, join links): `createOwned` roster and inboxes,
 *   viewer grants on shared lists (`atLeast`), the Exchange List display copy.
 * - Draw slices: assignments as inbox items (`ensureItem`), pending pairings,
 *   `ensureNotice` for names-drawn.
 *
 * @param {import('./snapshot.js').Snapshot} _snapshot
 * @param {Date} _now Passed in, never read from the clock, so "on the day"
 *   and closing are testable.
 * @returns {import('./steps.js').Step[]}
 */
export function plan(_snapshot, _now) {
	return [];
}
