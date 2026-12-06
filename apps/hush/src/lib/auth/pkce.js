// @ts-check
import { randomString } from '@djibb/protocol/id';

/**
 * PKCE for the connect ceremony (root ADR 0024 §4): only `S256` is
 * accepted, and the verifier must be 43–128 characters from the RFC 7636
 * unreserved set. `randomString`'s alphabet (A–Z a–z 0–9 - _) is a subset
 * of that set, so its output is a legal verifier.
 */

/** 64 characters of a 64-symbol alphabet: 384 bits. */
export const VERIFIER_LENGTH = 64;

/** @returns {string} */
export function createVerifier() {
	return randomString(VERIFIER_LENGTH);
}

/**
 * `base64url(SHA-256(verifier))`, unpadded: the `S256` code challenge.
 *
 * @param {string} verifier
 * @returns {Promise<string>}
 */
export async function challengeFor(verifier) {
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(verifier)
	);
	return base64url(new Uint8Array(digest));
}

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function base64url(bytes) {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
