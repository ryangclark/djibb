import { describe, it, expect } from 'vitest';
import { serializeCookie, readCookie, documentCookieJar } from './cookies.js';

describe('serializeCookie', () => {
	it('a session cookie has no Expires or Max-Age', () => {
		const c = serializeCookie('hush_token', 'v', { secure: true });
		expect(c).toBe('hush_token=v; Path=/; SameSite=Strict; Secure');
		expect(c).not.toMatch(/Max-Age|Expires/i);
	});

	it('a persistent cookie carries Max-Age in whole seconds', () => {
		expect(serializeCookie('hush_token', 'v', { maxAgeSeconds: 7776000.9, secure: true })).toBe(
			'hush_token=v; Path=/; SameSite=Strict; Max-Age=7776000; Secure'
		);
	});

	it('leaves Secure off for the http dev origin', () => {
		expect(serializeCookie('hush_token', 'v', { secure: false })).toBe('hush_token=v; Path=/; SameSite=Strict');
	});

	it('encodes the value so JSON survives', () => {
		const json = '{"token":"a;b=c","n":1}';
		const c = serializeCookie('hush_token', json, { secure: false });
		expect(c.split(';')[0]).not.toContain('"');
		expect(readCookie(c.split(';')[0], 'hush_token')).toBe(json);
	});
});

describe('readCookie', () => {
	it('finds a cookie among others and decodes it', () => {
		expect(readCookie('a=1; hush_token=x%3By; b=2', 'hush_token')).toBe('x;y');
	});
	it('does not match a cookie whose name merely ends the same', () => {
		expect(readCookie('not_hush_token=1', 'hush_token')).toBeNull();
	});
	it('is null when absent or empty', () => {
		expect(readCookie('', 'hush_token')).toBeNull();
		expect(readCookie('hush_token=', 'hush_token')).toBeNull();
	});
	it('is null on a malformed escape rather than throwing', () => {
		expect(readCookie('hush_token=%E0%A4%A', 'hush_token')).toBeNull();
	});
});

describe('documentCookieJar', () => {
	it('writes through document.cookie, and removes with Max-Age=0', () => {
		const written = /** @type {string[]} */ ([]);
		const doc = {
			get cookie() {
				return 'hush_token=v';
			},
			set cookie(v) {
				written.push(v);
			}
		};
		const jar = documentCookieJar({ doc, secure: true });
		expect(jar.get('hush_token')).toBe('v');
		jar.set('hush_token', 'w', {});
		jar.remove('hush_token');
		expect(written).toEqual([
			'hush_token=w; Path=/; SameSite=Strict; Secure',
			'hush_token=; Path=/; SameSite=Strict; Max-Age=0; Secure'
		]);
	});
});
