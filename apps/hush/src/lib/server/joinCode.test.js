// @ts-check
import { describe, expect, it } from 'vitest';
import { ids } from './ids.js';
import {
	checkJoinSecret,
	formatJoinCode,
	parseJoinCode,
	sameSecret
} from './joinCode.js';

const EXCHANGE = 'l/ExchangeListAAAAAAAAA';
const SLOT = 'i/SlotGrandmaAAAAAAAAAA';
const ring = { current: 'A', keys: { A: 'test-key-A-0123456789abcdef' } };
const P = 'A'.repeat(21);

describe('join codes', () => {
	it('carry the Exchange, the slot and the generation, and parse back', async () => {
		const secret = await ids(ring).joinSecret(EXCHANGE, SLOT, 3);
		const code = formatJoinCode({
			exchangeId: EXCHANGE,
			slotId: SLOT,
			generation: 3,
			secret
		});
		expect(code).toMatch(
			/^[A-Za-z0-9_-]{21}\.[A-Za-z0-9_-]{21}\.3\.[A-Za-z0-9_-]{21}$/
		);
		expect(parseJoinCode(code)).toEqual({
			exchangeId: EXCHANGE,
			slotId: SLOT,
			generation: 3,
			secret
		});
	});

	it('parse nothing that is not exactly that shape', () => {
		for (const bad of [
			'',
			'x',
			`${P}.${P}.${P}`,
			`${P}.${P}.1`,
			`${P}.${P}.0.${P}`,
			`${P}.${P}.01.${P}`,
			`${P}.${P}.1234567.${P}`,
			`${P}.${P}.1.${'A'.repeat(20)}`,
			`${P}.${P}.1.${P}.`,
			`${P}.${P}.1.${'A'.repeat(20)}=`,
			/** @type {any} */ (null),
			/** @type {any} */ (42)
		]) {
			expect(parseJoinCode(bad)).toBeNull();
		}
	});

	it('compare secrets whole, whatever their lengths', () => {
		expect(sameSecret('abc', 'abc')).toBe(true);
		expect(sameSecret('abc', 'abd')).toBe(false);
		expect(sameSecret('abc', 'ab')).toBe(false);
		expect(sameSecret('', '')).toBe(false);
	});

	it('check a secret against the generation it names, with no reads', async () => {
		const i = ids(ring);
		const one = await i.joinSecret(EXCHANGE, SLOT, 1);
		const two = await i.joinSecret(EXCHANGE, SLOT, 2);
		const at = { exchangeId: EXCHANGE, slotId: SLOT };
		expect(
			await checkJoinSecret(i, { ...at, generation: 2, secret: two })
		).toBe(true);
		// A secret moved onto another generation is a forgery.
		expect(
			await checkJoinSecret(i, { ...at, generation: 2, secret: one })
		).toBe(false);
		expect(
			await checkJoinSecret(i, {
				...at,
				slotId: 'i/Other',
				generation: 2,
				secret: two
			})
		).toBe(false);
	});

	it('check a link made under an older key, and refuse an unknown key version', async () => {
		const old = await ids(ring).joinSecret(EXCHANGE, SLOT, 1);
		const rotated = ids({
			current: 'B',
			keys: { A: ring.keys.A, B: 'test-key-B-fedcba9876543210' }
		});
		const at = { exchangeId: EXCHANGE, slotId: SLOT, generation: 1 };
		expect(await checkJoinSecret(rotated, { ...at, secret: old })).toBe(true);
		expect(
			await checkJoinSecret(rotated, { ...at, secret: `Z${old.slice(1)}` })
		).toBe(false);
	});
});
