// @ts-check
/**
 * A Wishlist item's want-count and the owner's taken mark, both in the
 * item's Quantity (Hush ADR 0001, ADR 0004). Never a description line.
 *
 * - A fixed count of N is `target_value: N, max_value: N` (default 1).
 * - Open-ended ("as many as you like") leaves out `max_value` and stores
 *   `target_value: 1`. Hush reads any Quantity with no max as open-ended.
 * - Marked received (the owner's taken mark) is `value = target_value`,
 *   djibb's "done", so it shows checked on djibb.com. `value` is otherwise
 *   unused on Wishlist items: claims live in Claims(W).
 */

/** @typedef {import('@djibb/protocol/list').Quantity} Quantity */

/**
 * `count: null` is open-ended.
 *
 * @typedef {{ count: number | null }} Want
 */

/** @returns {Quantity} */
export function newQuantity() {
	return { target_value: 1, max_value: 1, value: 0, unit: '' };
}

/**
 * @param {Quantity} q
 * @returns {Want}
 */
export function readWant(q) {
	return { count: q.max_value === undefined ? null : q.target_value };
}

/** @param {Quantity} q */
export function isReceived(q) {
	// Exactly djibb.com's checkbox (List.svelte), so the two agree.
	return q.value === q.target_value;
}

/**
 * @param {Quantity} q
 * @param {boolean} received
 * @returns {Quantity}
 */
export function markReceived(q, received) {
	return { ...q, value: received ? q.target_value : 0 };
}

/**
 * @param {Quantity} q The item's current Quantity; its unit, min_value and
 *   taken mark carry over.
 * @param {Want} want
 * @returns {Quantity}
 */
export function writeWant(q, { count }) {
	const received = isReceived(q);
	const { max_value: _max, ...rest } = q;
	const next =
		count === null
			? { ...rest, target_value: 1 }
			: { ...rest, target_value: count, max_value: count };
	return markReceived(next, received);
}
