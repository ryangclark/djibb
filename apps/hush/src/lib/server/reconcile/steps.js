// @ts-check
/**
 * The closed `Step` union: everything a reconcile can ask the executor to
 * do, listed up front from the ADRs. Later slices add *cases to the
 * planner*, not new shapes here; a new step type means a new handler in
 * `execute.js`, and the type checker refuses an unhandled one.
 *
 * Every step is a desired end state ("ensure …"), so applying it twice is
 * the same as applying it once.
 *
 * | Step                 | From                                                          |
 * | -------------------- | ------------------------------------------------------------- |
 * | `createOwned`        | ADR 0006: create at a derived id, then the owner check        |
 * | `ensureRole`         | ADR 0006 amendment: role delta, `exact` or `atLeast` (checker |
 * |                      | on Claims, viewer on an inbox or shared list, the service's   |
 * |                      | own admin → viewer on a closed Exchange); tagged with what it |
 * |                      | grants (`grant`), so its premise is checked by kind           |
 * | `ensureAbsent`       | ADR 0006 amendment: role delta (closing, unbind, giftees,     |
 * |                      | a shared list that's no longer linked)                        |
 * | `ensureItem`         | inbox copies, assignments, pending pairings (ADR 0003, 0005)  |
 * | `ensureItemFields`   | display pointer and copy repair, `Signed:` lines, seen mark   |
 * | `ensureItemQuantity` | restoring a tampered claim count (ADR 0003)                   |
 * | `ensureArchived`     | undo draw, suggestion removal (ADR 0003, 0005)                |
 * | `ensureNotice`       | the notify seam (ADR 0002 GH #119, ADR 0006 amendment)        |
 * | `ensureGiftees`      | Claims(W)'s `Giftee:` record, add-only (GH #204)              |
 */

/**
 * Roles the service may grant. Never `admin` or `owner` (never-do #3: an
 * admin can replace the owner); the executor refuses them at run time too.
 *
 * @typedef {'viewer' | 'checker' | 'editor'} GrantableRole
 */

/** @type {readonly GrantableRole[]} */
export const GRANTABLE_ROLES = ['viewer', 'checker', 'editor'];

/**
 * How `ensureRole` treats a role the account already holds. Every
 * `ensureRole` step states its mode; the executor has no default.
 *
 * - `exact`: set the role, demoting if needed. Use it on the service's own
 *   hidden entities (Claims, inboxes, rosters), where the service alone
 *   decides who holds what.
 * - `atLeast`: raise to the role, never lower. A role at or above it is
 *   left alone. Use it on Lists people also edit (the Exchange List and
 *   participants' shared lists), so a human's promotion is never undone.
 *
 * Order is djibb's `ROLE_RANK` (`viewer` < `checker` < `editor` < `admin` <
 * `owner`), compared with `roleAtLeast` from `@djibb/protocol/auth/rules`.
 * `admin` and `owner` are never targets, but count as above every target.
 * Either way the write sets the exact role, guarded by `expectedRole`.
 *
 * @typedef {'exact' | 'atLeast'} RoleMode
 */

/** @type {readonly RoleMode[]} */
export const ROLE_MODES = ['exact', 'atLeast'];

/**
 * Notification kinds (ADR 0002 GH #119). Content-free by type: a notice
 * names a person, a kind and a dedupe key, never a name, item or assignment.
 *
 * @typedef {'names-drawn' | 'reminder' | 'reveal' | 'inbox-new'} NoticeKind
 */

/** @type {readonly NoticeKind[]} */
export const NOTICE_KINDS = ['names-drawn', 'reminder', 'reveal', 'inbox-new'];

/**
 * @typedef {object} ItemSpec
 * @property {string} id A derived item id, so a repeat converges.
 * @property {string} parentId The entity or a section in it.
 * @property {string} name
 * @property {string} description
 * @property {string | null} referencesEntityId
 * @property {import('../djibb/gateway.js').Quantity} value
 */

/**
 * Item writes are compare-and-set against what the step was planned from.
 * `ensureItemFields.plannedFrom` holds the snapshot values of exactly the
 * fields it sets; `ensureItemQuantity.plannedFrom` holds the snapshot
 * quantity. The executor writes only while the item still reads as planned,
 * sending those values as djibb's `expected`, so it never overwrites a
 * giver's claim or a human's edit that landed after the snapshot. If the
 * item moved, the step is `superseded` and left to the next reconcile.
 *
 * @typedef {object} ItemFields
 * @property {string} [name]
 * @property {string} [description]
 * @property {string | null} [referencesEntityId]
 */

/**
 * What an `ensureRole` grants, so the executor's `premise` re-checks each
 * kind against its own rule (GH #199). Every `ensureRole` states one; none
 * is inferred from the role or the entity.
 *
 * - `exchange`: `viewer` on the Exchange List for a bound participant. No
 *   premise: the plan's word stands.
 * - `shared-list`: `viewer` on a participant's shared list for another
 *   participant (S5). Re-checked by `grantWanted`.
 * - `claims`: `checker` on Claims(W) for a giver who isn't one of W's
 *   giftees (S6). Re-checked by `claimsGrantWanted`, and once more after
 *   the write (see `executePlan`), because this one guards a secret.
 *
 * @typedef {'exchange' | 'shared-list' | 'claims'} GrantKind
 */

/** @type {readonly GrantKind[]} */
export const GRANT_KINDS = ['exchange', 'shared-list', 'claims'];

/**
 * @typedef {{ type: 'createOwned', entityId: string, olderIds: string[], init: import('../djibb/gateway.js').CreateInit }} CreateOwnedStep
 * @typedef {{ type: 'ensureRole', entityId: string, accountId: string, role: GrantableRole, mode: RoleMode, grant: Exclude<GrantKind, 'claims'> }} EnsurePlainRoleStep
 * @typedef {{ type: 'ensureRole', entityId: string, accountId: string, role: GrantableRole, mode: RoleMode, grant: 'claims', wishlistId: string }} EnsureClaimsRoleStep
 *   `wishlistId`: the W whose Claims entity this is, so the premise can ask
 *   the roster about W without reversing a derived id.
 * @typedef {EnsurePlainRoleStep | EnsureClaimsRoleStep} EnsureRoleStep
 * @typedef {{ type: 'ensureAbsent', entityId: string, accountId: string, onlyIf?: GrantableRole }} EnsureAbsentStep
 *   `onlyIf`: remove the member only while they hold exactly that role. Every
 *   `ensureAbsent` on a List people also edit (a participant's shared list)
 *   carries `onlyIf: 'viewer'`, the role the service grants there, so a
 *   human's own grant of anything more is never taken away. Without it (the
 *   service's own hidden entities) any non-owner role is removed.
 * @typedef {{ type: 'ensureItem', entityId: string, item: ItemSpec }} EnsureItemStep
 * @typedef {{ type: 'ensureItemFields', entityId: string, itemId: string, fields: ItemFields, plannedFrom: ItemFields }} EnsureItemFieldsStep
 * @typedef {{ type: 'ensureItemQuantity', entityId: string, itemId: string, value: import('../djibb/gateway.js').Quantity, plannedFrom: import('../djibb/gateway.js').Quantity, restore?: { author: string, seenSeq: number } }} EnsureItemQuantityStep
 *   `restore` (S7): a claim count put back to its author's. Just before the
 *   write, the repair runner reads the newest audit page and skips the step
 *   if the author wrote to the row after `seenSeq` (the last log entry the
 *   plan saw): their own write, even one setting the very value the restore
 *   was planned from, is never undone.
 * @typedef {{ type: 'ensureArchived', entityId: string, itemId: string }} EnsureArchivedStep
 * @typedef {{ type: 'ensureNotice', accountId: string, kind: NoticeKind, dedupeKey: string }} EnsureNoticeStep
 * @typedef {{ type: 'ensureGiftees', entityId: string, wishlistId: string, accounts: string[] }} EnsureGifteesStep
 *   Claims(W)'s description lists every account any Exchange has had bring
 *   W (`records/claimsHeader.js`). Add-only: the executor merges the
 *   missing accounts into what it reads, by compare-and-set, and never
 *   drops one. Refused unless the entity names this W as its source.
 */

/**
 * @typedef {CreateOwnedStep
 *   | EnsureRoleStep
 *   | EnsureAbsentStep
 *   | EnsureItemStep
 *   | EnsureItemFieldsStep
 *   | EnsureItemQuantityStep
 *   | EnsureArchivedStep
 *   | EnsureNoticeStep
 *   | EnsureGifteesStep} Step
 */

/** @typedef {Step['type']} StepType */

/** @type {readonly StepType[]} */
export const STEP_TYPES = [
	'createOwned',
	'ensureRole',
	'ensureAbsent',
	'ensureItem',
	'ensureItemFields',
	'ensureItemQuantity',
	'ensureArchived',
	'ensureNotice',
	'ensureGiftees'
];
