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
 *   service's own `setItemFields`. Only the service can write text after
 *   creation (`setItemFields` needs `EDIT_ROLES`), so once it has, every
 *   `Signed:` there is its own.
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
 */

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
 */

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
			rows.set(id, {
				author: e.accountId,
				authorQuantity: e.accountId ? quantityOf(a.item?.value) : null,
				serviceText: e.accountId === serviceAccountId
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
	if (e.serviceText) return record.signed;
	return e.author && record.sign === 'now' ? e.author : null;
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
 * The repair steps for one Claims(W): restore counts, strip and write
 * `Signed:` (see the header). Nothing unless its log was read this run.
 *
 * @param {import('./snapshot.js').ClaimsEntity} claims
 * @param {string} serviceAccountId
 * @param {{ sign?: ReadonlySet<string>, ledger?: Map<string, RowLedger> }} [opts]
 *   `sign`: rows whose author asked to sign them (the sign call).
 *   `ledger`: the log already read into one, to share the pass.
 * @returns {Step[]}
 */
export function integritySteps(claims, serviceAccountId, opts = {}) {
	if (!claims.entity || !claims.audited) return [];
	const ledger = opts.ledger ?? claimLedger(claims.audit, serviceAccountId);
	const sign = opts.sign ?? new Set();
	/** @type {Step[]} */
	const counts = [];
	/** @type {Step[]} */
	const texts = [];
	const items = [...claims.entity.items].sort((a, b) =>
		a.id < b.id ? -1 : a.id > b.id ? 1 : 0
	);
	for (const item of items) {
		const e = ledger.get(item.id);

		if (e?.author && e.authorQuantity && !sameQuantity(item.value, e.authorQuantity)) {
			counts.push({
				type: 'ensureItemQuantity',
				entityId: claims.id,
				itemId: item.id,
				value: e.authorQuantity,
				plannedFrom: item.value
			});
		}

		const asked = Boolean(e?.author && sign.has(item.id));
		/** @type {string | null} */
		let next = null;
		if (e?.serviceText) {
			// The service's own text: only an author's request changes it.
			if (asked && parseClaimRecord(item.description).signed !== e.author) {
				next = withSigned(item.description, e.author);
			}
		} else {
			const named =
				e?.author &&
				(asked || parseClaimRecord(item.description).sign === 'now')
					? e.author
					: null;
			if (named || hasSignedLine(item.description)) {
				next = withSigned(item.description, named);
			}
		}
		if (next !== null && next !== item.description) {
			texts.push({
				type: 'ensureItemFields',
				entityId: claims.id,
				itemId: item.id,
				fields: { description: next },
				plannedFrom: { description: item.description }
			});
		}
	}
	return [...counts, ...texts];
}
