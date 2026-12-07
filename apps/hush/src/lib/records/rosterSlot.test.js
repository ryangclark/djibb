// @ts-check
import { describe, expect, it } from 'vitest';
import { formatRosterSlot, parseRosterSlot } from './rosterSlot.js';

const ACCOUNT = 'a/AAAAAAAAAAAAAAAAAAAAA';
const LIST = 'l/BBBBBBBBBBBBBBBBBBBBB';
const OLD = 'l/OOOOOOOOOOOOOOOOOOOOO';
const OLDER = 'l/PPPPPPPPPPPPPPPPPPPPP';

const EMPTY = {
	link: 1,
	accountId: null,
	wishlistId: null,
	lensId: null,
	unshared: [],
	revoked: false
};

describe('RosterSlot', () => {
	it('round-trips a binding', () => {
		const slot = {
			...EMPTY,
			link: 2,
			accountId: ACCOUNT,
			wishlistId: LIST
		};
		const text = formatRosterSlot(slot);
		expect(text).toBe(`Link: 2\nAccount: ${ACCOUNT}\nWishlist: ${LIST}`);
		expect(parseRosterSlot(text)).toEqual(slot);
	});

	it('reads a slot nobody has joined as link 1 with no account', () => {
		expect(parseRosterSlot('')).toEqual(EMPTY);
		expect(formatRosterSlot(parseRosterSlot(''))).toBe('Link: 1');
	});

	it('trusts only well-formed ids and link numbers', () => {
		expect(
			parseRosterSlot('Link: -3\nAccount: Grandma\nWishlist: a/notalist')
		).toEqual(EMPTY);
		expect(parseRosterSlot('Link: 1e9').link).toBe(1);
	});

	it('takes the first of a repeated line, so a second Account never wins', () => {
		expect(
			parseRosterSlot(`Account: ${ACCOUNT}\nAccount: a/CCCCCCCCCCCCCCCCCCCCC`)
				.accountId
		).toBe(ACCOUNT);
	});

	it('keeps every Unshared: tombstone, once each, and the Revoked: mark', () => {
		const slot = {
			...EMPTY,
			accountId: ACCOUNT,
			wishlistId: LIST,
			unshared: [OLD, OLDER],
			revoked: true
		};
		const text = formatRosterSlot(slot);
		expect(text).toBe(
			`Link: 1\nAccount: ${ACCOUNT}\nWishlist: ${LIST}\nUnshared: ${OLD}\nUnshared: ${OLDER}\nRevoked: yes`
		);
		expect(parseRosterSlot(text)).toEqual(slot);
		expect(
			parseRosterSlot(`Unshared: ${OLD}\nUnshared: ${OLD}\nUnshared: junk`)
				.unshared
		).toEqual([OLD]);
		expect(parseRosterSlot('Revoked: no').revoked).toBe(false);
	});
});
