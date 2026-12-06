import { describe, it, expect } from 'vitest';
import { retryAfterSeconds } from './retryAfter.js';

/** @param {string} body @param {Record<string, string>} [headers] */
const err = (body, headers = {}) => ({ bodyText: body, headers: new Headers(headers) });

describe('retryAfterSeconds (a 429 from /auth/magic/request)', () => {
	it('prefers retry_after_seconds from the JSON body', () => {
		expect(retryAfterSeconds(err('{"retry_after_seconds":42}', { 'Retry-After': '7' }))).toBe(42);
	});

	it('reads Retry-After when the JSON body has no retry_after_seconds', () => {
		expect(retryAfterSeconds(err('{"error":"rate_limited"}', { 'Retry-After': '90' }))).toBe(90);
	});

	it('reads Retry-After when the body is not JSON', () => {
		expect(retryAfterSeconds(err('Too Many Requests', { 'Retry-After': '30' }))).toBe(30);
	});

	it('falls back to 60 seconds when neither says', () => {
		expect(retryAfterSeconds(err(''))).toBe(60);
		expect(retryAfterSeconds(err('{}', { 'Retry-After': 'soon' }))).toBe(60);
	});
});
