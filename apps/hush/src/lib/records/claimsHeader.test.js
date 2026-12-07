// @ts-check
import { describe, expect, it } from 'vitest';
import { formatClaimsHeader, parseClaimsHeader } from './claimsHeader.js';

const W = 'l/WishlistAAAAAAAAAAAAA';
const JOE = 'a/JoeAAAAAAAAAAAAAAAAAA';
const MAY = 'a/MayAAAAAAAAAAAAAAAAAA';

describe('ClaimsHeader', () => {
	it('round-trips the source and the giftees, once each, in order', () => {
		const header = { wishlistId: W, giftees: [JOE, MAY] };
		const text = formatClaimsHeader(header);
		expect(text).toBe(`Hush claims for: ${W}\nGiftee: ${JOE}\nGiftee: ${MAY}`);
		expect(parseClaimsHeader(text)).toEqual(header);
	});

	it('reads the description every Claims(W) was made with', () => {
		expect(parseClaimsHeader(`Hush claims for: ${W}`)).toEqual({
			wishlistId: W,
			giftees: []
		});
	});

	it('keeps only well-formed account ids, once each', () => {
		expect(
			parseClaimsHeader(`Hush claims for: ${W}\nGiftee: ${JOE}\nGiftee: Grandma\nGiftee: ${JOE}`)
				.giftees
		).toEqual([JOE]);
	});

	it('reads nothing from an empty description', () => {
		expect(parseClaimsHeader('')).toEqual({ wishlistId: null, giftees: [] });
	});
});
