import { describe, it, expect, vi } from 'vitest';
import {
	PARTYSOCKET_OPTIONS,
	backoffDelayMs,
	retryWaitMs,
	jitteredUrlProvider,
	keepSocketFresh
} from './reconnect.js';

describe('socket reconnect backoff (GH #211)', () => {
	it('connects the first time without waiting', () => {
		expect(backoffDelayMs(0)).toBe(0);
		expect(retryWaitMs(0, () => 0.99)).toBe(0);
	});

	it('starts at 1s and doubles, instead of retrying flat', () => {
		expect([1, 2, 3, 4, 5, 6].map(backoffDelayMs)).toEqual([
			1_000, 2_000, 4_000, 8_000, 16_000, 32_000
		]);
	});

	it('caps at 60s', () => {
		expect(backoffDelayMs(7)).toBe(60_000);
		expect(backoffDelayMs(50)).toBe(60_000);
	});

	it('jitter is multiplicative: delay × (0.5 + random)', () => {
		expect(retryWaitMs(3, () => 0)).toBe(2_000);
		expect(retryWaitMs(3, () => 0.5)).toBe(4_000);
		expect(retryWaitMs(3, () => 0.999)).toBeLessThan(6_000);
		// Two sockets behind one IP, same retry, different draws → different waits.
		expect(retryWaitMs(3, () => 0.1)).not.toBe(retryWaitMs(3, () => 0.9));
	});

	it('partysocket adds no delay of its own (the provider owns the whole wait)', () => {
		expect(PARTYSOCKET_OPTIONS.minReconnectionDelay).toBe(0);
		expect(PARTYSOCKET_OPTIONS.maxReconnectionDelay).toBe(0);
	});

	it('the URL provider waits by partysocket’s own retryCount, so it never drifts', async () => {
		/** @type {number[]} */
		const waits = [];
		const sleep = (/** @type {number} */ ms) => {
			waits.push(ms);
			return Promise.resolve();
		};
		const socket = { retryCount: 0 };
		const provide = jitteredUrlProvider('wss://x/list/websocket?l=a', () => socket, {
			random: () => 0.5,
			sleep
		});

		expect(await provide()).toBe('wss://x/list/websocket?l=a'); // first connect: no wait
		socket.retryCount = 1;
		await provide();
		socket.retryCount = 4;
		await provide();
		// reconnect() / a long-enough uptime resets partysocket's count; so do we.
		socket.retryCount = 0;
		await provide();
		expect(waits).toEqual([retryWaitMs(1, () => 0.5), retryWaitMs(4, () => 0.5)]);
	});
});

describe('keepSocketFresh: catch up on reopen, resume on focus/online', () => {
	function setup() {
		const socket = Object.assign(new EventTarget(), {
			readyState: 0,
			reconnect: vi.fn()
		});
		const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
		const win = new EventTarget();
		const pull = vi.fn();
		const stop = keepSocketFresh({ socket, pull, doc, win });
		return { socket, doc, win, pull, stop };
	}

	it('does not pull on the first open, pulls on every open after (pokes were lost while down)', () => {
		const { socket, pull } = setup();
		socket.dispatchEvent(new Event('open'));
		expect(pull).not.toHaveBeenCalled();
		socket.dispatchEvent(new Event('open'));
		socket.dispatchEvent(new Event('open'));
		expect(pull).toHaveBeenCalledTimes(2);
	});

	it('on visible/online with the socket not open: reconnect now and pull', () => {
		const { socket, doc, win, pull } = setup();
		socket.readyState = 3; // CLOSED, waiting out a backoff
		doc.dispatchEvent(new Event('visibilitychange'));
		expect(socket.reconnect).toHaveBeenCalledTimes(1);
		expect(pull).toHaveBeenCalledTimes(1);
		win.dispatchEvent(new Event('online'));
		expect(socket.reconnect).toHaveBeenCalledTimes(2);
		expect(pull).toHaveBeenCalledTimes(2);
	});

	it('leaves an open socket alone, and ignores becoming hidden', () => {
		const { socket, doc, win, pull } = setup();
		socket.readyState = 1; // OPEN
		doc.dispatchEvent(new Event('visibilitychange'));
		win.dispatchEvent(new Event('online'));
		socket.readyState = 3;
		doc.visibilityState = 'hidden';
		doc.dispatchEvent(new Event('visibilitychange'));
		expect(socket.reconnect).not.toHaveBeenCalled();
		expect(pull).not.toHaveBeenCalled();
	});

	it('stop() removes every listener', () => {
		const { socket, doc, win, pull, stop } = setup();
		stop();
		socket.readyState = 3;
		socket.dispatchEvent(new Event('open'));
		socket.dispatchEvent(new Event('open'));
		doc.dispatchEvent(new Event('visibilitychange'));
		win.dispatchEvent(new Event('online'));
		expect(socket.reconnect).not.toHaveBeenCalled();
		expect(pull).not.toHaveBeenCalled();
	});
});
