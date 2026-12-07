// @ts-check
import { describe, expect, it } from 'vitest';
import { formatRosterSlot, parseRosterSlot } from './rosterSlot.js';

const ACCOUNT = 'a/AAAAAAAAAAAAAAAAAAAAA';
const LIST = 'l/BBBBBBBBBBBBBBBBBBBBB';

describe('RosterSlot', () => {
	it('round-trips a binding', () => {
		const slot = {
			link: 2,
			accountId: ACCOUNT,
			wishlistId: LIST,
			lensId: null
		};
		const text = formatRosterSlot(slot);
		expect(text).toBe(`Link: 2\nAccount: ${ACCOUNT}\nWishlist: ${LIST}`);
		expect(parseRosterSlot(text)).toEqual(slot);
	});

	it('reads a slot nobody has joined as link 1 with no account', () => {
		expect(parseRosterSlot('')).toEqual({
			link: 1,
			accountId: null,
			wishlistId: null,
			lensId: null
		});
		expect(formatRosterSlot(parseRosterSlot(''))).toBe('Link: 1');
	});

	it('trusts only well-formed ids and link numbers', () => {
		expect(
			parseRosterSlot('Link: -3\nAccount: Grandma\nWishlist: a/notalist')
		).toEqual({ link: 1, accountId: null, wishlistId: null, lensId: null });
		expect(parseRosterSlot('Link: 1e9').link).toBe(1);
	});

	it('takes the first of a repeated line, so a second Account never wins', () => {
		expect(
			parseRosterSlot(`Account: ${ACCOUNT}\nAccount: a/CCCCCCCCCCCCCCCCCCCCC`)
				.accountId
		).toBe(ACCOUNT);
	});
});
