// @ts-check
import { createTransport, anonymous, DjibbHttpError } from '@djibb/client/transport';
import { apiOrigin } from '$lib/config';
import { magicLinkRequestBody } from '$lib/auth/ceremony.js';

/**
 * The two connect-ceremony calls Hush makes with `fetch` (root ADR 0024).
 * Both go out without a credential: they are how one is obtained.
 */
const ceremonyApi = () =>
	createTransport({
		baseUrl: apiOrigin,
		credential: anonymous({ origin: globalThis.location?.origin ?? '' })
	});

/** Thrown on a 429 from `/auth/magic/request`. */
export class TooManyRequestsError extends Error {
	/** @param {number} retryAfterSeconds */
	constructor(retryAfterSeconds) {
		super(`Too many requests (retry in ${retryAfterSeconds}s)`);
		this.name = 'TooManyRequestsError';
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

/**
 * Ask djibb to email a connect-ceremony link. The server answers 200
 * whether or not it knows the address, so success says nothing about it.
 *
 * @param {{ email: string, challenge: string }} input
 */
export async function requestMagicLink({ email, challenge }) {
	const origin = globalThis.location.origin;
	try {
		await ceremonyApi().post('/auth/magic/request', {
			json: magicLinkRequestBody({ email, origin, challenge }),
			parse: 'none'
		});
	} catch (err) {
		if (err instanceof DjibbHttpError && err.status === 429) {
			let seconds = 60;
			try {
				const body = JSON.parse(err.bodyText);
				if (typeof body?.retry_after_seconds === 'number') seconds = body.retry_after_seconds;
			} catch {
				const header = Number.parseInt(err.headers.get('Retry-After') ?? '', 10);
				if (Number.isFinite(header)) seconds = header;
			}
			throw new TooManyRequestsError(seconds);
		}
		throw err;
	}
}

/**
 * @typedef {object} MintedCredential
 * @property {string} token
 * @property {string} accountId
 * @property {string | null} credentialId
 */

/**
 * Exchange the returned code and the stored verifier for a Bearer token.
 * The token is returned exactly once. A 400 `invalid_grant` means the code
 * was used, expired, or doesn't match the verifier.
 *
 * @param {{ code: string, verifier: string }} input
 * @returns {Promise<MintedCredential>}
 */
export async function exchangeCode({ code, verifier }) {
	/** @type {{ access_token: string, account_id: string, credential_id?: string }} */
	const body = await ceremonyApi().post('/auth/connect/token', {
		json: { code, code_verifier: verifier }
	});
	return {
		token: body.access_token,
		accountId: body.account_id,
		credentialId: body.credential_id ?? null
	};
}
