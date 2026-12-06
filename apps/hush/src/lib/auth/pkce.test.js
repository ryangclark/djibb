import { describe, it, expect } from 'vitest';
import { createVerifier, challengeFor, base64url, VERIFIER_LENGTH } from './pkce.js';

describe('PKCE', () => {
	it('matches the RFC 7636 appendix B S256 example', async () => {
		expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
			'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
		);
	});

	it('makes verifiers the server accepts: 43–128 unreserved characters', () => {
		const verifier = createVerifier();
		expect(verifier).toHaveLength(VERIFIER_LENGTH);
		expect(VERIFIER_LENGTH).toBeGreaterThanOrEqual(43);
		expect(VERIFIER_LENGTH).toBeLessThanOrEqual(128);
		expect(verifier).toMatch(/^[A-Za-z0-9\-._~]+$/);
	});

	it('makes a fresh verifier each time', () => {
		expect(createVerifier()).not.toBe(createVerifier());
	});

	it('challenges are unpadded base64url of a 32-byte digest', async () => {
		const challenge = await challengeFor(createVerifier());
		expect(challenge).toHaveLength(43);
		expect(challenge).toMatch(/^[A-Za-z0-9\-_]+$/);
	});

	it('base64url swaps the URL-unsafe characters and drops padding', () => {
		expect(base64url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
	});
});
