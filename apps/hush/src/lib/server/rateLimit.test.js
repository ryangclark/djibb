// @ts-check
import { describe, expect, it } from 'vitest';
import { LIMITS, checkLimit, noLimits } from './rateLimit.js';
import { Refusal } from './exchanges.js';

/**
 * A limiter that counts calls per rule and key against `LIMITS`, for tests.
 *
 * @returns {import('./rateLimit.js').Limiter & { asked: string[] }}
 */
function countingLimiter() {
	/** @type {Map<string, number>} */
	const used = new Map();
	/** @type {string[]} */
	const asked = [];
	return {
		asked,
		allow: async (rule, key) => {
			asked.push(`${rule}:${key}`);
			const k = `${rule}:${key}`;
			used.set(k, (used.get(k) ?? 0) + 1);
			return /** @type {number} */ (used.get(k)) <= LIMITS[rule].limit;
		}
	};
}

describe('checkLimit (the rate-limit seam)', () => {
	it('refuses as slow-down (429) once a caller spends their budget, per caller', async () => {
		const limiter = countingLimiter();
		for (let i = 0; i < LIMITS.reissue.limit; i++) {
			await checkLimit(limiter, 'reissue', 'a/ryan');
		}
		const err = await checkLimit(limiter, 'reissue', 'a/ryan').catch((e) => e);
		expect(err).toBeInstanceOf(Refusal);
		expect(err).toMatchObject({ reason: 'slow-down', status: 429 });
		// Someone else's budget is untouched.
		await expect(checkLimit(limiter, 'reissue', 'a/may')).resolves.toBe(
			undefined
		);
	});

	it('keys signed-in rules by account and the preview by address, with reissue tightest', () => {
		for (const [rule, { by }] of Object.entries(LIMITS)) {
			expect(by, rule).toBe(rule === 'preview' ? 'address' : 'account');
		}
		const others = Object.entries(LIMITS)
			.filter(([rule]) => rule !== 'reissue')
			.map(([, l]) => l.limit / l.periodSeconds);
		expect(LIMITS.reissue.limit / LIMITS.reissue.periodSeconds).toBeLessThan(
			Math.min(...others)
		);
	});

	it('lets everything through by default (production enforcement is a follow-up)', async () => {
		for (let i = 0; i < 100; i++) await checkLimit(noLimits, 'reissue', 'a/x');
	});

	it('fails open when the limiter itself errors', async () => {
		const broken = {
			allow: async () => {
				throw new Error('limiter down');
			}
		};
		await expect(checkLimit(broken, 'join', 'a/may')).resolves.toBe(undefined);
	});
});
