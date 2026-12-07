// @ts-check
/**
 * Claims(W)'s integrity, from its audit log (Hush ADR 0003 §Integrity,
 * GH #114; S7, issue #135). Pure: the log and the entity come from
 * `loadSnapshot` (one full read of each Claims(W) log per reconcile, no
 * cursor: ADR 0006), and the steps go through the executor.
 *
 * A giver is a narrowed `checker`: they can create a row (with any text)
 * and set any row's count, nothing else. djibb items carry no author, so
 * the service reads one from the log:
 *
 * - **The author** of a row is the account of the first `succeeded`
 *   `createListItem` of its id. A later create of the same id is a no-op
 *   in djibb (logged as succeeded all the same), so it never counts.
 * - **The author's count** is the Quantity of the author's latest
 *   `succeeded` write to the row: its create's `value`, or a
 *   `setItemQuantity`'s `quantity`. A skipped write (a missed `expected`)
 *   changed nothing and doesn't count.
 * - **The service's text**: the row's description was last written by the
 *   service's own `setItemFields`, **and** the row reads exactly what that
 *   write set (`serviceDescription`). Only the service can write text after
 *   creation (`setItemFields` needs `EDIT_ROLES`), so once it has, every
 *   `Signed:` there is its own. The exact match matters because the entity
 *   and its log are two reads: a log read after the service's rewrite must
 *   not vouch for the giver's older text an earlier entity read returned.
 *
 * The rules:
 *
 * 1. **Restore.** A row whose Quantity differs from its author's count is
 *    set back to exactly that Quantity (`ensureItemQuantity`, compare-and-
 *    set on the Quantity read). Nobody but its author (and the service's
 *    own restore) can have moved it there.
 * 2. **Signed.** A row whose text isn't the service's loses every
 *    `Signed:` line, and gets `Signed: <author>` when it says `Sign: now`
 *    (a named claim, GH #114) or its author asked (`sign`). One
 *    `ensureItemFields` per row, compare-and-set on the text read. Rows
 *    with no `Signed:` and nothing to sign are left byte-for-byte alone.
 *
 * Both are idempotent: after the restore the row reads as its author's
 * count, and after the rewrite its text is the service's. A row the log
 * can't attribute (no create seen, or a null author) is never restored or
 * signed; a `Signed:` on it is still removed, erring toward anonymity.
 *
 * Bounds (review of #212):
 *
 * - A rewrite longer than djibb's cap (`MAX_DESCRIPTION`; the codec writes
 *   `Item:a` back as `Item: a`, so a near-cap row can grow) is never
 *   planned: djibb would refuse it on every run. That row keeps its text,
 *   and since names never come from row text, it names nobody in Hush.
 * - At most `MAX_REPAIRS_PER_RUN` rows per Claims(W) per run
 *   (`planRepairs`), chosen by worth so forged low-id rows can't starve a
 *   restore (see `integritySteps`); the rest
 *   wait for the next reconcile.
 * - A restore carries its author and the last log entry the plan saw, so
 *   the repair runner (`repair.js`) can skip it if the author wrote since.
 */

import { TEXT_LIMITS } from '@djibb/protocol/list';
import { canonicalQuantity, sameQuantity } from '../djibb/gateway.js';
import {
	hasSignedLine,
	parseClaimRecord,
	withSigned
} from '$lib/records/claimRecord.js';

/** @typedef {import('../djibb/gateway.js').AuditEntry} AuditEntry */
/** @typedef {import('../djibb/gateway.js').Quantity} Quantity */
/** @typedef {import('./steps.js').Step} Step */

/**
 * What the log says about one row.
 *
 * @typedef {object} RowLedger
 * @property {string | null} author The first create's authenticated author.
 * @property {Quantity | null} authorQuantity The author's latest written
 *   Quantity, or `null` when the log doesn't hold a readable one.
 * @property {boolean} serviceText The description was last written by the service.
 * @property {string | null} serviceDescription What the service wrote then
 *   (`null` unless `serviceText`). A row's text counts as the service's only
 *   when it reads exactly this: the entity and the log are separate reads,
 *   so a log newer than the entity must not vouch for older text.
 */

/** djibb refuses a longer item description (`TEXT_LIMITS.item.description`). */
export const MAX_DESCRIPTION = TEXT_LIMITS.item.description;

/**
 * Is this row's text, as read, the service's own?
 *
 * @param {{ description: string }} row
 * @param {RowLedger | undefined} e
 */
function serviceWrote(row, e) {
	return Boolean(e?.serviceText && e.serviceDescription === row.description);
}

/** @param {unknown} v @returns {Quantity | null} */
function quantityOf(v) {
	if (!v || typeof v !== 'object') return null;
	const o = /** @type {Record<string, unknown>} */ (v);
	if (typeof o.value !== 'number' || typeof o.target_value !== 'number')
		return null;
	return canonicalQuantity(/** @type {Quantity} */ (o));
}

/** @param {unknown} v */
const str = (v) => (typeof v === 'string' ? v : null);

/**
 * Read a Claims(W) log (oldest first) into one ledger entry per row.
 *
 * @param {AuditEntry[]} audit
 * @param {string} serviceAccountId
 * @returns {Map<string, RowLedger>}
 */
export function claimLedger(audit, serviceAccountId) {
	/** @type {Map<string, RowLedger>} */
	const rows = new Map();
	for (const e of audit) {
		if (e.status !== 'succeeded' || !e.args) continue;
		const a = /** @type {Record<string, any>} */ (e.args);
		if (e.name === 'createListItem') {
			const id = str(a.item?.id);
			// A repeat create is djibb's quiet no-op: the first one stands.
			if (!id || rows.has(id)) continue;
			const byService = e.accountId === serviceAccountId;
			rows.set(id, {
				author: e.accountId,
				authorQuantity: e.accountId ? quantityOf(a.item?.value) : null,
				serviceText: byService,
				serviceDescription: byService ? (str(a.item?.description) ?? '') : null
			});
		} else if (e.name === 'setItemQuantity') {
			const row = rows.get(str(a.itemId) ?? '');
			if (row?.author && e.accountId === row.author) {
				row.authorQuantity = quantityOf(a.quantity);
			}
		} else if (e.name === 'setItemFields') {
			const row = rows.get(str(a.id) ?? '');
			if (!row) continue;
			if (a.fields?.description !== undefined) {
				row.serviceText = e.accountId === serviceAccountId;
				row.serviceDescription = row.serviceText
					? str(a.fields.description)
					: null;
			}
			if (a.fields?.value !== undefined && row.author && e.accountId === row.author) {
				row.authorQuantity = quantityOf(a.fields.value);
			}
		}
	}
	return rows;
}

/**
 * Who a row is signed by, as the service vouches: the `Signed:` of text
 * the service wrote, or the author of a row that says `Sign: now` (the
 * service signs it, now or at the next chance). Never a line someone
 * else wrote. `null`: anonymous.
 *
 * @param {{ id: string, description: string }} row
 * @param {Map<string, RowLedger>} ledger
 * @returns {string | null}
 */
export function signerOf(row, ledger) {
	const e = ledger.get(row.id);
	if (!e) return null;
	const record = parseClaimRecord(row.description);
	if (serviceWrote(row, e)) return record.signed;
	return e.author && record.sign === 'now' ? e.author : null;
}

/**
 * Who the row's text, as read, is signed by **in writing** by the service:
 * its own `Signed:` line, or `null`. Unlike `signerOf`, never the author
 * of a `Sign: now` row the service hasn't signed yet, so the sign call
 * says "signed" only when it is.
 *
 * @param {{ id: string, description: string }} row
 * @param {Map<string, RowLedger>} ledger
 * @returns {string | null}
 */
export function serviceSignedBy(row, ledger) {
	const e = ledger.get(row.id);
	return e && serviceWrote(row, e) ? parseClaimRecord(row.description).signed : null;
}

/**
 * The rows `account` wrote, by the log: "which claims are mine" (GH #114),
 * answered only to that account. Sorted.
 *
 * @param {Map<string, RowLedger>} ledger
 * @param {string} account
 * @returns {string[]}
 */
export function minesOf(ledger, account) {
	return [...ledger]
		.flatMap(([id, e]) => (e.author === account ? [id] : []))
		.sort();
}

/**
 * Each row `account` wrote, at the count they last wrote to it (S8, GH
 * #136): the author's count, the very number a restore puts back. Told
 * only to that account, beside `minesOf`. It is what lets their client
 * tell a 0 they wrote (an Unclaim: retracted, theirs) from a 0 someone
 * else wrote (restored at the next reconcile, still their claim). A row
 * whose count the log can't read is left out.
 *
 * @param {Map<string, RowLedger>} ledger
 * @param {string} account
 * @returns {Record<string, number>}
 */
export function myCountsOf(ledger, account) {
	/** @type {Record<string, number>} */
	const out = {};
	for (const [id, e] of [...ledger].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
		// Read as the client reads a row's count (`claimRows`): whole, never below 0.
		if (e.author === account && e.authorQuantity) {
			const v = e.authorQuantity.value;
			out[id] = Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
		}
	}
	return out;
}

/**
 * The repair steps for one Claims(W): restore counts, strip and write
 * `Signed:` (see the header). Nothing unless its log was read this run.
 *
 * @param {import('./snapshot.js').ClaimsEntity} claims
 * @param {string} serviceAccountId
 * @param {{ sign?: ReadonlySet<string>, ledger?: Map<string, RowLedger>, maxRows?: number }} [opts]
 *   `sign`: rows whose author asked to sign them (the sign call).
 *   `ledger`: the log already read into one, to share the pass.
 *   `maxRows`: repair at most this many rows; the rest wait for the next
 *   run. A hostile giver can create rows to repair, so a run's writes are
 *   bounded. Rows are chosen by what the repair is worth, never by id alone
 *   (a giver picks their own row ids, so id order could be gamed):
 *   0. a row its author asked to sign (the sign call);
 *   1. a count restore (someone changed a claim);
 *   2. a `Sign: now` signing (a name the giver asked for);
 *   3. a strip of a forged `Signed:` only. Cosmetic: names never come from
 *      row text, so a forged line misleads only djibb.com's raw view.
 *   Ties go by row id.
 * @returns {Step[]}
 */
export function integritySteps(claims, serviceAccountId, opts = {}) {
	if (!claims.entity || !claims.audited) return [];
	const ledger = opts.ledger ?? claimLedger(claims.audit, serviceAccountId);
	const sign = opts.sign ?? new Set();
	const maxRows = opts.maxRows ?? Infinity;
	const seenSeq = claims.audit.length ? claims.audit[claims.audit.length - 1].seq : 0;
	/** @type {{ id: string, rank: number, count: Step | null, text: Step | null }[]} */
	const candidates = [];
	for (const item of claims.entity.items) {
		const e = ledger.get(item.id);

		/** @type {Step | null} */
		let count = null;
		if (e?.author && e.authorQuantity && !sameQuantity(item.value, e.authorQuantity)) {
			count = {
				type: 'ensureItemQuantity',
				entityId: claims.id,
				itemId: item.id,
				value: e.authorQuantity,
				plannedFrom: item.value,
				restore: { author: e.author, seenSeq }
			};
		}

		const asked = Boolean(e?.author && sign.has(item.id));
		/** @type {string | null} */
		let next = null;
		/** @type {string | null} */
		let named = null;
		if (e && serviceWrote(item, e)) {
			// The service's own text: only an author's request changes it.
			if (asked && parseClaimRecord(item.description).signed !== e.author) {
				named = e.author;
				next = withSigned(item.description, e.author);
			}
		} else {
			named =
				e?.author &&
				(asked || parseClaimRecord(item.description).sign === 'now')
					? e.author
					: null;
			if (named || hasSignedLine(item.description)) {
				next = withSigned(item.description, named);
			}
		}
		// A rewrite djibb would refuse (it can outgrow the cap: `Item:a`
		// reads back as `Item: a`) is never planned, or it would fail every
		// run. The row stays as it is; names never come from row text, so a
		// forged line there names nobody in Hush.
		/** @type {Step | null} */
		const text =
			next !== null && next !== item.description && next.length <= MAX_DESCRIPTION
				? {
						type: 'ensureItemFields',
						entityId: claims.id,
						itemId: item.id,
						fields: { description: next },
						plannedFrom: { description: item.description }
					}
				: null;
		if (!count && !text) continue;
		const rank = asked && text ? 0 : count ? 1 : named ? 2 : 3;
		candidates.push({ id: item.id, rank, count, text });
	}
	/** @param {string} a @param {string} b */
	const byIdOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
	const chosen = candidates
		.sort((a, b) => a.rank - b.rank || byIdOrder(a.id, b.id))
		.slice(0, maxRows)
		.sort((a, b) => byIdOrder(a.id, b.id));
	return [
		...chosen.flatMap((c) => (c.count ? [c.count] : [])),
		...chosen.flatMap((c) => (c.text ? [c.text] : []))
	];
}

/**
 * Rows repaired per run at most, per Claims(W) (review of #212): each W
 * has its own budget, so a giver flooding one W can't starve the others.
 */
export const MAX_REPAIRS_PER_RUN = 20;

/**
 * The repair steps for every Claims(W) a snapshot read with its log, at
 * most `MAX_REPAIRS_PER_RUN` rows per W (Wishlist id order, then row id).
 * Pure; run after the role steps, apart from them (`repair.js`).
 *
 * @param {import('./snapshot.js').Snapshot} s
 * @returns {Step[]}
 */
export function planRepairs(s) {
	return Object.keys(s.claims)
		.sort()
		.flatMap((w) =>
			integritySteps(s.claims[w], s.serviceAccountId, {
				maxRows: MAX_REPAIRS_PER_RUN
			})
		);
}
