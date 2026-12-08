// @ts-check
import { describe, expect, it } from 'vitest';
import { claimSheetCopy } from './claimSheet.js';

const base = { locked: false, yours: 0, addsToYours: false, taken: false, maybe: false };

describe('claimSheetCopy', () => {
	it('unlocked: says what’s yours, and offers a Maybe only when it isn’t one or claimed', () => {
		expect(claimSheetCopy(base)).toEqual({
			status: null,
			maybeNote: false,
			lockNote: false,
			button: 'Claim',
			offerMaybe: true
		});
		expect(claimSheetCopy({ ...base, yours: 1, addsToYours: true, taken: true })).toMatchObject({
			status: { tone: 'ink', text: 'You’re already getting this. Claiming again adds to yours.' },
			button: 'Claim another',
			offerMaybe: false
		});
		expect(claimSheetCopy({ ...base, yours: 2 }).status?.text).toBe(
			'You’re already getting 2. This one will be a separate claim.'
		);
		expect(claimSheetCopy({ ...base, taken: true })).toMatchObject({
			status: { tone: 'warn', text: 'Already taken. Claim anyway if you’ve already got one.' },
			button: 'Claim anyway'
		});
		expect(claimSheetCopy({ ...base, maybe: true })).toMatchObject({ maybeNote: true, offerMaybe: false });
	});

	it('locked: the same sheet whether it’s yours, a Maybe, or neither', () => {
		const plain = claimSheetCopy({ ...base, locked: true });
		const mine = claimSheetCopy({ ...base, locked: true, yours: 1, addsToYours: true, taken: true, maybe: true });
		const maybe = claimSheetCopy({ ...base, locked: true, maybe: true });
		for (const copy of [plain, mine, maybe]) {
			expect(copy.maybeNote).toBe(false);
			expect(copy.lockNote).toBe(true);
			expect(copy.button).toBe('Claim');
			expect(copy.offerMaybe).toBe(true);
			expect(copy.status?.text ?? '').not.toMatch(/already getting|Maybes/);
		}
		// Taken is public (everyone sees it on the list), so it can show.
		expect(mine.status?.text).toBe('Already taken. Claim anyway if you’ve already got one.');
		expect(plain.status).toBe(null);
	});
});
