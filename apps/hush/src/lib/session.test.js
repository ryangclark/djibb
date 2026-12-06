import { describe, it, expect, vi, beforeEach } from 'vitest';

/** Requests in flight, settled by the test in whatever order it likes. */
const pending = /** @type {Array<{ resolve: (v: unknown) => void, reject: (e: unknown) => void }>} */ ([]);
let hasToken = true;

vi.mock('$lib/api/client', async () => {
	const { DjibbHttpError } = await import('@djibb/client/transport');
	return {
		DjibbHttpError,
		api: {
			get: () => new Promise((resolve, reject) => pending.push({ resolve, reject }))
		}
	};
});
vi.mock('$lib/auth/browser.js', () => ({
	tokenStore: { read: () => (hasToken ? { token: 't' } : null) }
}));

const { SessionState } = await import('./session.svelte.js');
const { DjibbHttpError } = await import('@djibb/client/transport');

const unauthorized = () => new DjibbHttpError(401, 'Unauthorized', '', new Headers(), '/auth/session');
const alice = { id: 'a/alice' };

beforeEach(() => {
	pending.length = 0;
	hasToken = true;
});

describe('SessionState.fetchSession (review #3)', () => {
	it('a newer fetch supersedes one in flight: the stale 401 is ignored', async () => {
		const session = new SessionState();
		const boot = session.fetchSession(); // old token
		const afterSignIn = session.fetchSession(); // fresh token
		expect(pending).toHaveLength(2); // the second call was not skipped

		pending[1].resolve({ accounts: [alice] });
		await afterSignIn;
		pending[0].reject(unauthorized());
		await boot;

		expect(session.expired).toBe(false);
		expect(session.currentAccountId).toBe('a/alice');
		expect(session.hasLoaded).toBe(true);
	});

	it('a stale success cannot overwrite a newer answer either', async () => {
		const session = new SessionState();
		const first = session.fetchSession();
		const second = session.fetchSession();
		pending[1].reject(unauthorized());
		await second;
		pending[0].resolve({ accounts: [alice] });
		await first;

		expect(session.expired).toBe(true);
		expect(session.currentAccountId).toBeNull();
	});

	it('status stays loading until the newest request settles', async () => {
		const session = new SessionState();
		const first = session.fetchSession();
		const second = session.fetchSession();
		pending[0].resolve({ accounts: [alice] });
		await first;
		expect(session.status).toBe('loading');
		pending[1].resolve({ accounts: [alice] });
		await second;
		expect(session.status).toBe('idle');
	});

	it('a 401 with no token is plain signed-out, not expired', async () => {
		hasToken = false;
		const session = new SessionState();
		const p = session.fetchSession();
		pending[0].reject(unauthorized());
		await p;
		expect(session.expired).toBe(false);
		expect(session.hasLoaded).toBe(true);
	});
});
