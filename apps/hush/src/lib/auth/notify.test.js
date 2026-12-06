import { describe, it, expect, afterEach } from 'vitest';
import { createNotifier } from './notify.js';

let n = 0;
const stops = /** @type {Array<() => void>} */ ([]);
afterEach(() => stops.splice(0).forEach((s) => s()));

/** Two tabs on one private channel. */
function tabs() {
	const channelName = `hush.auth.test.${++n}`;
	return [createNotifier({ channelName }), createNotifier({ channelName })];
}
const settle = () => new Promise((r) => setTimeout(r, 30));

describe('tab notifications', () => {
	it('another tab hears signed-out', async () => {
		const [a, b] = tabs();
		let heard = 0;
		stops.push(b.listen({ onSignedOut: () => heard++, onSignedIn: () => {} }));
		a.announce({ type: 'signed-out' });
		await settle();
		expect(heard).toBe(1);
	});

	it('a tab ignores its own messages (no navigating away mid-wipe)', async () => {
		const [a] = tabs();
		let heard = 0;
		stops.push(a.listen({ onSignedOut: () => heard++, onSignedIn: () => heard++ }));
		a.announce({ type: 'signed-out' });
		a.announce({ type: 'signed-in', accountId: 'a/x' });
		await settle();
		expect(heard).toBe(0);
	});

	it('signed-in carries the account id, never a token', async () => {
		const [a, b] = tabs();
		/** @type {unknown} */ let raw;
		const spy = new BroadcastChannel(`hush.auth.test.${n}`);
		stops.push(() => spy.close());
		spy.onmessage = (e) => (raw = e.data);
		let account = '';
		stops.push(b.listen({ onSignedOut: () => {}, onSignedIn: (id) => (account = id) }));
		a.announce({ type: 'signed-in', accountId: 'a/x' });
		await settle();
		expect(account).toBe('a/x');
		expect(Object.keys(/** @type {object} */ (raw)).sort()).toEqual(['accountId', 'from', 'type']);
	});
});
