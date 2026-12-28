// @ts-check
import { createVerifier, challengeFor } from './pkce.js';

/**
 * The connect ceremony (root ADR 0024; client contract in
 * docs/creating-a-client.md, Step 2): Hush sends the person to djibb with
 * a PKCE challenge and the label "Hush", djibb shows its consent page, and
 * the browser comes back to `/accounts/verified?code=`. Hush exchanges the
 * code and its verifier for a Bearer token.
 *
 * The verifier must survive the round trip. Google returns in the same tab,
 * but a magic link opens a new one, so the pending ceremony lives in
 * `localStorage` (shared across tabs), not `sessionStorage`. A link opened
 * on another device or in a mail app's in-app browser finds nothing here:
 * that's the missing-verifier case GH #101 asks Hush to explain.
 */

export const CLIENT_LABEL = 'Hush';
export const PENDING_KEY = 'hush.connect.pending';

/**
 * A magic link lives 15 minutes (server-cf `TOKEN_TTL_SECONDS`), then
 * there's the consent page. Past this, a pending ceremony is stale.
 */
export const PENDING_MAX_AGE_MS = 30 * 60 * 1000;

/**
 * How long djibb honors the code it sends back (server-cf
 * `CODE_TTL_SECONDS`). Past this, retrying the exchange is pointless.
 */
export const CODE_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * @typedef {object} PendingConnect
 * @property {string} verifier
 * @property {boolean} sharedDevice The sign-in screen's checkbox, carried
 *   across the redirect so the token lands in the right storage.
 * @property {string} returnTo Where to go after sign-in (GH #86: back to
 *   the screen the person was on when their credential expired).
 * @property {number} startedAt
 */

/**
 * Starts a ceremony: makes a verifier, stores it, returns the challenge.
 * Starting again replaces any earlier pending ceremony, so only the
 * latest link or Google attempt can complete.
 *
 * @param {{ storage: Pick<Storage, 'setItem'>, sharedDevice: boolean, returnTo?: string, now?: number }} input
 * @returns {Promise<{ challenge: string }>}
 */
export async function beginConnect({ storage, sharedDevice, returnTo = '/', now = Date.now() }) {
	const verifier = createVerifier();
	/** @type {PendingConnect} */
	const pending = { verifier, sharedDevice, returnTo: safeReturnTo(returnTo), startedAt: now };
	storage.setItem(PENDING_KEY, JSON.stringify(pending));
	return { challenge: await challengeFor(verifier) };
}

/**
 * Reads and removes the pending ceremony. `null` when there is none, it is
 * stale, or it is unreadable: the caller shows the GH #101 explainer.
 *
 * @param {{ storage: Pick<Storage, 'getItem' | 'removeItem'>, now?: number }} input
 * @returns {PendingConnect | null}
 */
export function takePending({ storage, now = Date.now() }) {
	const raw = storage.getItem(PENDING_KEY);
	storage.removeItem(PENDING_KEY);
	if (!raw) return null;
	try {
		const value = JSON.parse(raw);
		if (
			typeof value?.verifier !== 'string' ||
			typeof value.startedAt !== 'number' ||
			now - value.startedAt > PENDING_MAX_AGE_MS
		) {
			return null;
		}
		return {
			verifier: value.verifier,
			sharedDevice: value.sharedDevice === true,
			returnTo: safeReturnTo(value.returnTo),
			startedAt: value.startedAt
		};
	} catch {
		return null;
	}
}

/**
 * Puts a taken ceremony back while its exchange waits out a rate limit, so
 * reloading the page can still finish it. A newer ceremony is left alone.
 *
 * @param {{ storage: Pick<Storage, 'getItem' | 'setItem'>, pending: PendingConnect }} input
 */
export function keepPending({ storage, pending }) {
	if (storage.getItem(PENDING_KEY) === null) {
		storage.setItem(PENDING_KEY, JSON.stringify(pending));
	}
}

/**
 * Removes a ceremony `keepPending` put back, and only that one.
 *
 * @param {{ storage: Pick<Storage, 'getItem' | 'removeItem'>, pending: PendingConnect }} input
 */
export function dropPending({ storage, pending }) {
	if (storage.getItem(PENDING_KEY) === JSON.stringify(pending)) storage.removeItem(PENDING_KEY);
}

/**
 * The Google start URL. A top-level navigation, not a fetch: djibb reads
 * Hush's origin from the `Referer` and returns the browser to it.
 *
 * @param {string} apiOrigin
 * @param {string} challenge
 */
export function googleConnectUrl(apiOrigin, challenge) {
	const params = new URLSearchParams({
		connect: '1',
		code_challenge: challenge,
		label: CLIENT_LABEL
	});
	return `${apiOrigin.replace(/\/$/, '')}/auth/google?${params}`;
}

/**
 * The `POST /auth/magic/request` body for a connect-ceremony link.
 *
 * @param {{ email: string, origin: string, challenge: string }} input
 */
export function magicLinkRequestBody({ email, origin, challenge }) {
	return {
		email,
		connect: { origin, code_challenge: challenge, label: CLIENT_LABEL }
	};
}

// Any C0 control character or DEL. Browsers strip tabs and newlines from
// URLs, which turns `/\t/evil.example` into `//evil.example`.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/**
 * Only same-origin paths: never let a stored value send the person
 * off-site after sign-in. The browser's own URL parser decides, so the
 * check can't disagree with where navigation would actually go.
 *
 * @param {unknown} value
 * @param {string} [origin] This app's origin. Defaults to the page's.
 * @returns {string} a path, query and hash on this origin, or `/`
 */
export function safeReturnTo(value, origin = globalThis.location?.origin ?? 'http://localhost') {
	if (typeof value !== 'string' || !value.startsWith('/') || CONTROL_CHARS.test(value)) {
		return '/';
	}
	let url;
	try {
		url = new URL(value, origin);
	} catch {
		return '/';
	}
	if (url.origin !== origin) return '/';
	if (url.pathname.startsWith('/sign-in') || url.pathname.startsWith('/accounts/verified')) {
		return '/';
	}
	return url.pathname + url.search + url.hash;
}
