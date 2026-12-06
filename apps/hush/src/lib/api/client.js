// @ts-check
import { createTransport } from '@djibb/client/transport';
import { apiOrigin } from '$lib/config';
import { djibbCredential } from '$lib/auth/browser.js';

/**
 * The credentialed transport for plain djibb HTTP calls, shaped like
 * djibb-com's `api` (so the forked `session.svelte.js` uses it unchanged)
 * but presenting the Bearer token from the connect ceremony instead of the
 * session cookie. Rebuilt per call: the token can change under a live tab
 * (sign-in elsewhere, renewal, sign-out).
 */
const transport = () => createTransport({ baseUrl: apiOrigin, credential: djibbCredential() });

/** @type {import('@djibb/client/transport').Transport} */
export const api = {
	get: (path, opts) => transport().get(path, opts),
	post: (path, opts) => transport().post(path, opts),
	patch: (path, opts) => transport().patch(path, opts),
	del: (path, opts) => transport().del(path, opts),
	request: (method, path, opts) => transport().request(method, path, opts)
};

export { DjibbHttpError } from '@djibb/client/transport';
