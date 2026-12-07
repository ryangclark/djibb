// @ts-check

/**
 * Websocket reconnect backoff for Hush (GH #211).
 *
 * Hush learns about changes only through websocket pokes, and a browser
 * opens every socket anonymously (no Bearer on a handshake), so djibb
 * rate-limits them per IP. partysocket's default retries roughly every
 * 10s forever; behind a shared IP (a household router, a carrier's CGNAT)
 * that keeps spending the same budget, so a throttled IP never recovers.
 *
 * A browser can't read the handshake's HTTP status, so a 429 looks like
 * any refused handshake: the socket closes without opening. Both back off
 * the same way: 10s, then doubling, capped at 5 minutes, plus a random
 * share of each wait so sockets behind one IP don't retry in lockstep.
 * A socket that opens resets the ladder.
 */

/** partysocket options: the growing, capped delay between attempts. */
export const RECONNECT = Object.freeze({
	minReconnectionDelay: 10_000,
	reconnectionDelayGrowFactor: 2,
	maxReconnectionDelay: 300_000
});

/** Up to this share of the scheduled delay is added as jitter. */
const JITTER_RATIO = 0.5;

/**
 * The delay partysocket waits before attempt `retry` (0 is the first
 * connect). Mirrors partysocket's own formula over `RECONNECT`.
 *
 * @param {number} retry
 */
export function backoffDelayMs(retry) {
	if (retry <= 0) return 0;
	const { minReconnectionDelay, reconnectionDelayGrowFactor, maxReconnectionDelay } = RECONNECT;
	return Math.min(
		minReconnectionDelay * reconnectionDelayGrowFactor ** (retry - 1),
		maxReconnectionDelay
	);
}

/**
 * Random extra wait for attempt `retry`: between 0 and half its delay.
 *
 * @param {number} retry
 * @param {() => number} [random]
 */
export function jitterMs(retry, random = Math.random) {
	return Math.floor(backoffDelayMs(retry) * JITTER_RATIO * random());
}

/**
 * A partysocket URL provider that waits a jittered extra delay before each
 * retry (partysocket has no jitter of its own). Call `onOpen` when the
 * socket opens so the next drop starts from the bottom of the ladder.
 *
 * @param {string} url
 * @param {{ random?: () => number, sleep?: (ms: number) => Promise<void> }} [deps]
 */
export function jitteredUrlProvider(url, deps = {}) {
	const random = deps.random ?? Math.random;
	const sleep =
		deps.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
	let attempt = 0;
	return {
		/** @returns {Promise<string>} */
		provide: async () => {
			const wait = jitterMs(attempt++, random);
			if (wait > 0) await sleep(wait);
			return url;
		},
		onOpen: () => {
			attempt = 1;
		}
	};
}
