import { describe, it, expect } from 'vitest';
import {
	RECONNECT,
	backoffDelayMs,
	jitterMs,
	jitteredUrlProvider
} from './reconnect.js';

describe('socket reconnect backoff (GH #211)', () => {
	it('connects the first time without waiting', () => {
		expect(backoffDelayMs(0)).toBe(0);
		expect(jitterMs(0, () => 1)).toBe(0);
	});

	it('starts at 10s and grows, instead of retrying flat every ~10s', () => {
		expect(backoffDelayMs(1)).toBe(10_000);
		expect(backoffDelayMs(2)).toBe(20_000);
		expect(backoffDelayMs(3)).toBe(40_000);
		for (let n = 1; n < 10; n++) {
			expect(backoffDelayMs(n + 1)).toBeGreaterThanOrEqual(backoffDelayMs(n));
		}
	});

	it('caps at 5 minutes', () => {
		expect(backoffDelayMs(6)).toBe(300_000);
		expect(backoffDelayMs(50)).toBe(300_000);
		expect(RECONNECT.maxReconnectionDelay).toBe(300_000);
	});

	it('mirrors the options handed to partysocket', () => {
		const { minReconnectionDelay, reconnectionDelayGrowFactor, maxReconnectionDelay } =
			RECONNECT;
		expect(backoffDelayMs(4)).toBe(
			Math.min(minReconnectionDelay * reconnectionDelayGrowFactor ** 3, maxReconnectionDelay)
		);
	});

	it('jitter is a random share of the scheduled delay, up to half of it', () => {
		expect(jitterMs(3, () => 0)).toBe(0);
		expect(jitterMs(3, () => 0.999999)).toBeLessThanOrEqual(backoffDelayMs(3) / 2);
		expect(jitterMs(3, () => 0.5)).toBe(backoffDelayMs(3) / 4);
		// Two clients behind one IP, same retry, different draws → different waits.
		expect(jitterMs(3, () => 0.1)).not.toBe(jitterMs(3, () => 0.9));
	});

	it('the URL provider adds no wait on the first connect, then jitters each retry', async () => {
		/** @type {number[]} */
		const waits = [];
		const sleep = (/** @type {number} */ ms) => {
			waits.push(ms);
			return Promise.resolve();
		};
		const { provide, onOpen } = jitteredUrlProvider('wss://x/list/websocket?l=a', {
			random: () => 0.5,
			sleep
		});

		expect(await provide()).toBe('wss://x/list/websocket?l=a');
		expect(await provide()).toBe('wss://x/list/websocket?l=a');
		expect(await provide()).toBe('wss://x/list/websocket?l=a');
		expect(waits).toEqual([jitterMs(1, () => 0.5), jitterMs(2, () => 0.5)]);

		// A socket that opened resets the ladder: the next drop starts again at retry 1.
		onOpen();
		await provide();
		expect(waits.at(-1)).toBe(jitterMs(1, () => 0.5));
	});
});
