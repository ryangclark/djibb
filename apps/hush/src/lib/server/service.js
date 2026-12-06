// @ts-check
/**
 * The service's composition root: the one module that reads the service's
 * secrets and wires the gateway and the keyring. Everything else takes them
 * as arguments, so it runs the same against the in-memory gateway in tests.
 *
 * Secrets (Hush Worker only; never djibb-server, never `.dev.vars`; issue
 * #128 / #130):
 *
 * - `DJIBB_SERVICE_TOKEN`: the `a/hush` Bearer token from `seed-service`.
 * - `HUSH_ID_KEYRING`: the ADR 0006 HMAC keyring as JSON,
 *   `{"current":"A","keys":{"A":"<key>"}}`. Each key string is the key
 *   itself: its UTF-8 bytes are what the HMAC uses, and it is not
 *   base64-decoded. Make one from 32 random bytes, base64url-encoded, e.g.
 *   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
 *   Never change a key string once ids exist under it; rotate by adding a
 *   new version.
 *
 * Locally, put both in `apps/hush/.env` (gitignored); mint the token with
 * `npm run seed-service -- --account a/hush --name Hush --execute --local`.
 */

import { env } from '$env/dynamic/private';
import { error } from '@sveltejs/kit';
import { apiOrigin } from '$lib/config';
import { createHttpGateway } from './djibb/http.js';
import { SERVICE_ACCOUNT_ID } from './djibb/gateway.js';
import { ids, parseKeyring } from './ids.js';

/**
 * The gateway, acting as the service. `origin` is Hush's own origin, sent as
 * `Origin` so djibb's CSRF gate admits the service's writes; it must be in
 * djibb's `AUTHORIZED_DOMAINS` (it is the same origin the app is served
 * from, which already has to be listed for the app itself).
 *
 * @param {{ url: URL }} event
 */
export function serviceGateway(event) {
	const token = env.DJIBB_SERVICE_TOKEN;
	if (!token) error(503, 'the Hush service is not configured');
	return createHttpGateway({
		baseUrl: apiOrigin,
		token,
		origin: event.url.origin,
		accountId: SERVICE_ACCOUNT_ID
	});
}

/** The derived-id functions, under the configured keyring. */
export function serviceIds() {
	const raw = env.HUSH_ID_KEYRING;
	if (!raw) error(503, 'the Hush service is not configured');
	return ids(parseKeyring(raw));
}
