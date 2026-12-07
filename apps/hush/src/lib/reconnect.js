// @ts-check

/**
 * Websocket reconnect policy for Hush (GH #211).
 *
 * Hush learns about changes only through websocket pokes, and a browser
 * opens every socket anonymously (no Bearer on a handshake), so djibb
 * rate-limits handshakes per IP (`RL_ANON_SOCKET`, 600/min). partysocket's
 * default backoff starts at 3s and grows ×1.3 to a 10s cap, then retries
 * every 10s forever. Behind a shared IP (a household router, a carrier's
 * CGNAT) that keeps spending the same budget, so a throttled IP never
 * recovers.
 *
 * A browser can't read the handshake's HTTP status, so a 429 (or the DO's
 * 503 when an entity is full) looks like any refused handshake: the socket
 * closes without opening. All of them back off the same way: 1s, doubling,
 * capped at 60s, each wait multiplied by a random 0.5–1.5 so sockets behind
 * one IP don't retry in lockstep. partysocket's own delay is set to zero;
 * the URL provider does the whole wait, keyed off partysocket's public
 * `retryCount`, so its resets (after `minUptime` of uptime, or on
 * `reconnect()`) are ours too.
 *
 * Budget check against 600/min per IP: a refused socket's first minute is
 * attempts at ~0, 1, 3, 7, 15, 31s (about 6), then about one a minute at
 * the cap. A device holds about 4 sockets (Exchange, Wishlist, Claims,
 * inbox), so about 24 handshakes in a refused minute, then about 4 a
 * minute: 600/24 ≈ 25 devices storming at once, about 150 in steady state.
 *
 * Pokes sent while a socket is down are lost, so `keepSocketFresh` pulls
 * on every reopen, and reconnects at once when the tab becomes visible or
 * the network comes back rather than waiting out a backoff.
 */

/** partysocket options: no delay of its own; `jitteredUrlProvider` waits. */
export const PARTYSOCKET_OPTIONS = Object.freeze({
	minReconnectionDelay: 0,
	maxReconnectionDelay: 0
});

const MIN_DELAY_MS = 1_000;
const GROW_FACTOR = 2;
const MAX_DELAY_MS = 60_000;

/**
 * The base delay before attempt `retry` (0 is the first connect).
 *
 * @param {number} retry
 */
export function backoffDelayMs(retry) {
	if (retry <= 0) return 0;
	return Math.min(MIN_DELAY_MS * GROW_FACTOR ** (retry - 1), MAX_DELAY_MS);
}

/**
 * The actual wait before attempt `retry`: the base delay × (0.5 + random).
 *
 * @param {number} retry
 * @param {() => number} [random]
 */
export function retryWaitMs(retry, random = Math.random) {
	return Math.floor(backoffDelayMs(retry) * (0.5 + random()));
}

/**
 * A partysocket URL provider that waits out the jittered backoff before
 * each retry, reading the attempt number from the socket itself.
 *
 * @param {string} url
 * @param {() => { retryCount: number } | undefined} getSocket
 * @param {{ random?: () => number, sleep?: (ms: number) => Promise<void> }} [deps]
 * @returns {() => Promise<string>}
 */
export function jitteredUrlProvider(url, getSocket, deps = {}) {
	const random = deps.random ?? Math.random;
	const sleep =
		deps.sleep ?? ((/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms)));
	return async () => {
		const wait = retryWaitMs(getSocket()?.retryCount ?? 0, random);
		if (wait > 0) await sleep(wait);
		return url;
	};
}

const OPEN = 1;

/**
 * Keep a socket's entity current across gaps. Pulls on every open after the
 * first (pokes sent while it was down are lost), and when the tab becomes
 * visible or the browser comes back online with the socket not open,
 * reconnects now and pulls. Returns a function that removes the listeners.
 *
 * @param {{
 *   socket: EventTarget & { readyState: number, reconnect: () => void },
 *   pull: () => unknown,
 *   doc?: EventTarget & { visibilityState: string },
 *   win?: EventTarget,
 * }} input
 */
export function keepSocketFresh({
	socket,
	pull,
	doc = globalThis.document,
	win = globalThis.window
}) {
	let opened = false;
	const onOpen = () => {
		if (opened) pull();
		opened = true;
	};
	const resume = () => {
		if (socket.readyState === OPEN) return;
		socket.reconnect();
		pull();
	};
	const onVisibility = () => {
		if (doc?.visibilityState === 'visible') resume();
	};

	socket.addEventListener('open', onOpen);
	doc?.addEventListener('visibilitychange', onVisibility);
	win?.addEventListener('online', resume);
	return () => {
		socket.removeEventListener('open', onOpen);
		doc?.removeEventListener('visibilitychange', onVisibility);
		win?.removeEventListener('online', resume);
	};
}
