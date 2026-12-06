// Forked from apps/djibb-com/src/lib/session.svelte.js at main @ 76d776954 (GH #129; extraction: GH #155).
// Diff against the base: git diff 76d776954:apps/djibb-com/src/lib/session.svelte.js HEAD:apps/hush/src/lib/session.svelte.js
//
// Hush changes: one account per device and no switcher (Hush ADR 0005,
// GH #124), so the workspace list, the active-workspace selection and the
// account-switching helpers are gone; `currentAccountId` is simply the
// one account the Bearer token names. A 401 while holding a token is an
// expired or revoked credential, surfaced as `expired`.

import { getContext, setContext } from 'svelte';
import { api, DjibbHttpError } from '$lib/api/client';
import { tokenStore } from '$lib/auth/browser.js';

export const STATUSES = {
	idle: 'idle',
	loading: 'loading'
};

const SESSION_KEY = Symbol('SESSION');

/**
 * @returns {SessionState}
 */
export function getSessionState() {
	return getContext(SESSION_KEY);
}

export function setSessionState() {
	return setContext(SESSION_KEY, new SessionState());
}

class SessionState {
	/** @type {readonly import("@djibb/protocol/account").Account[]} */
	accounts = $state([]);
	/** @type {string|null} */
	currentAccountId = $state(null);
	error = $state();
	status = $state(STATUSES.idle);
	/**
	 * Flips true after the first fetchSession completes (success OR
	 * unauthenticated). Page-level effects that depend on
	 * `currentAccountId` should gate on this — otherwise they fire
	 * with `currentAccountId === null` during the brief window
	 * between mount and session-resolve.
	 */
	hasLoaded = $state(false);
	/**
	 * The stored credential was refused (401): it expired or was revoked.
	 * Not a sign-out: the local copy stays for the same person to sign
	 * back in to (GH #86).
	 */
	expired = $state(false);

	async fetchSession() {
		if (this.status !== STATUSES.idle) {
			console.warn(
				'`SessionState.fetchSession()` error: state must be `idle` to fetch'
			);
			return;
		}

		this.status = STATUSES.loading;
		const hadToken = tokenStore.read() !== null;

		try {
			const session = /** @type {{ accounts: any[] }} */ (
				await api.get('/auth/session')
			);
			this.error = undefined;
			this.expired = false;
			this.accounts = session.accounts;
			this.currentAccountId = session.accounts[0]?.id ?? null;
		} catch (err) {
			// 401 is "signed out" — a normal resting state, not an error.
			if (err instanceof DjibbHttpError && err.status === 401) {
				this.accounts = [];
				this.currentAccountId = null;
				this.expired = hadToken;
				this.error = undefined;
				this.status = STATUSES.idle;
				this.hasLoaded = true;
				return;
			}
			this.error = err;
			this.accounts = [];
			this.currentAccountId = null;
		}

		this.status = STATUSES.idle;
		this.hasLoaded = true;
	}
}
