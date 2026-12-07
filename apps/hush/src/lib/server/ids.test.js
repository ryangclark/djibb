// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { parseKey } from '@djibb/protocol/id';
import { ids, parseKeyring, resolveAcrossVersions, versionOf } from './ids.js';

const KEY_A = 'test-key-A-0123456789abcdef';
const KEY_B = 'test-key-B-fedcba9876543210';

const ringA = { current: 'A', keys: { A: KEY_A } };
const ringB = { current: 'B', keys: { A: KEY_A, B: KEY_B } };

const SUFFIX_RE = /^[A-Za-z0-9_-]{21}$/;

describe('ids', () => {
	it('gives the same id for the same source', async () => {
		const a1 = ids(ringA);
		const a2 = ids({ current: 'A', keys: { A: KEY_A } });
		expect(await a1.claims('l/wishlist')).toBe(await a2.claims('l/wishlist'));
		expect(await a1.inbox('a/grandma')).toBe(await a1.inbox('a/grandma'));
	});

	it('gives a different id per source and per kind', async () => {
		const i = ids(ringA);
		const all = await Promise.all([
			i.claims('l/one'),
			i.claims('l/two'),
			i.inbox('l/one'),
			i.roster('l/one'),
			i.section('l/one', 'claims'),
			i.section('l/one', 'suggestions'),
			i.inboxCopy('i/one'),
			i.notice('a/x', 'names-drawn', 'l/one'),
			i.rosterSlot('l/one', 'i/one')
		]);
		expect(new Set(all.map((id) => id.slice(2))).size).toBe(all.length);
	});

	it('gives a different id under each key version, marked by the first char', async () => {
		const underA = await ids(ringA).claims('l/wishlist');
		const underB = await ids(ringB).claims('l/wishlist');
		expect(underA).not.toBe(underB);
		expect(versionOf(underA)).toBe('A');
		expect(versionOf(underB)).toBe('B');
		// Only the first char is the version; the HMAC part differs too.
		expect(underA.slice(3)).not.toBe(underB.slice(3));
	});

	it('gives a different id under a different key with the same version char', async () => {
		const other = ids({ current: 'A', keys: { A: 'another-secret-key-0000' } });
		expect(await other.claims('l/w')).not.toBe(await ids(ringA).claims('l/w'));
	});

	it("uses djibb's 21-char URL alphabet and the right prefix", async () => {
		const i = ids(ringA);
		const cases = /** @type {const} */ ([
			[await i.claims('l/w'), 'list'],
			[await i.inbox('a/x'), 'list'],
			[await i.roster('l/x'), 'list'],
			[await i.section('l/x', 'claims'), 'group'],
			[await i.inboxCopy('i/c'), 'item'],
			[await i.notice('a/x', 'reveal', 'k'), 'item'],
			[await i.rosterSlot('l/x', 'i/s'), 'item']
		]);
		for (const [id, type] of cases) {
			const parsed = parseKey(id);
			expect(parsed, id).not.toBeNull();
			expect(parsed?.[0]).toBe(type);
			expect(parsed?.[1]).toMatch(SUFFIX_RE);
		}
	});

	it('covers the whole alphabet over many ids (no stuck bits)', async () => {
		const i = ids(ringA);
		const seen = new Set();
		for (let n = 0; n < 200; n++) {
			for (const ch of (await i.claims(`l/${n}`)).slice(3)) seen.add(ch);
		}
		expect(seen.size).toBe(64);
	});

	it('lists every version, current first, and resolves across them', async () => {
		const i = ids(ringB);
		const candidates = await i.acrossVersions('claims', 'l/wishlist');
		expect(candidates).toEqual([
			await ids(ringB).claims('l/wishlist'),
			await ids(ringA).claims('l/wishlist')
		]);
		const old = candidates[1];
		expect(
			await resolveAcrossVersions(candidates, async (id) => id === old)
		).toBe(old);
		expect(
			await resolveAcrossVersions(candidates, async () => false)
		).toBeNull();
	});

	it('acrossVersions takes the same arguments as the kind', async () => {
		const i = ids(ringA);
		expect(await i.acrossVersions('section', 'l/x', 'claims')).toEqual([
			await i.section('l/x', 'claims')
		]);
	});

	it('refuses a malformed keyring', () => {
		expect(() => ids({ current: 'A', keys: {} })).toThrow();
		expect(() => ids({ current: 'B', keys: { A: KEY_A } })).toThrow();
		expect(() => ids({ current: 'AA', keys: { AA: KEY_A } })).toThrow();
		expect(() => ids({ current: '+', keys: { '+': KEY_A } })).toThrow();
		expect(() => ids({ current: 'A', keys: { A: 'short' } })).toThrow();
		expect(parseKeyring(JSON.stringify(ringB))).toEqual(ringB);
	});

	it('measures key length in UTF-8 bytes, not characters', () => {
		// 8 characters of 2 bytes each: 16 bytes, long enough.
		expect(() =>
			ids({ current: 'A', keys: { A: 'é'.repeat(8) } })
		).not.toThrow();
		// 15 bytes: too short.
		expect(() => ids({ current: 'A', keys: { A: 'a'.repeat(15) } })).toThrow();
		// 7 characters of 2 bytes each: 14 bytes, too short.
		expect(() => ids({ current: 'A', keys: { A: 'é'.repeat(7) } })).toThrow();
		expect(() =>
			ids({ current: 'A', keys: { A: new Uint8Array(16) } })
		).not.toThrow();
		expect(() =>
			ids({ current: 'A', keys: { A: new Uint8Array(15) } })
		).toThrow();
	});

	it('uses the key string itself as the key bytes (no base64 decoding)', async () => {
		const asString = await ids({ current: 'A', keys: { A: KEY_A } }).claims(
			'l/w'
		);
		const asBytes = await ids({
			current: 'A',
			keys: { A: new TextEncoder().encode(KEY_A) }
		}).claims('l/w');
		expect(asBytes).toBe(asString);
	});

	it('does not cache a failed key import', async () => {
		const spy = vi
			.spyOn(crypto.subtle, 'importKey')
			.mockImplementationOnce(() => Promise.reject(new Error('transient')));
		try {
			const i = ids(ringA);
			await expect(i.claims('l/w')).rejects.toThrow('transient');
			expect(await i.claims('l/w')).toBe(await ids(ringA).claims('l/w'));
		} finally {
			spy.mockRestore();
		}
	});

	describe('joinSecret', () => {
		it('is 21 URL-alphabet chars, the key version first', async () => {
			const s = await ids(ringB).joinSecret('l/x', 'i/s', 1);
			expect(s).toMatch(SUFFIX_RE);
			expect(s[0]).toBe('B');
		});

		it('changes with the Exchange, the slot and the generation', async () => {
			const i = ids(ringA);
			const all = await Promise.all([
				i.joinSecret('l/x', 'i/s', 1),
				i.joinSecret('l/x', 'i/s', 2),
				i.joinSecret('l/x', 'i/t', 1),
				i.joinSecret('l/y', 'i/s', 1)
			]);
			expect(new Set(all).size).toBe(all.length);
		});

		it('never equals a derived id suffix for the same source', async () => {
			const i = ids(ringA);
			expect(await i.joinSecret('l/x', 'i/s', 1)).not.toBe(
				(await i.rosterSlot('l/x', 'i/s')).slice(2)
			);
		});

		it('can be made under an older key version, and not under an unknown one', async () => {
			const i = ids(ringB);
			expect(await i.joinSecret('l/x', 'i/s', 1, 'A')).toBe(
				await ids(ringA).joinSecret('l/x', 'i/s', 1)
			);
			await expect(i.joinSecret('l/x', 'i/s', 1, 'Z')).rejects.toThrow();
		});
	});
});
