// @ts-check
import { describe, expect, it } from 'vitest';
import { emptyGivingRow, formatGivingRow, givingRowKind, parseGivingRow } from './givingRow.js';

const W = 'l/WishlistAAAAAAAAAAAAA';
const EX = 'l/ExchangeAAAAAAAAAAAAA';

describe('GivingRow', () => {
	it('round-trips what a Maybe saves', () => {
		const row = {
			...emptyGivingRow(),
			forName: 'Aunt May',
			wishlistId: W,
			itemId: 'i/ScarfAAAAAAAAAAAAAAAA',
			exchangeId: EX,
			link: 'https://example.com/scarf',
			price: 'about $30'
		};
		const text = formatGivingRow(row);
		expect(text).toBe(
			[
				'For: Aunt May',
				`Wishlist: ${W}`,
				'Item id: i/ScarfAAAAAAAAAAAAAAAA',
				`Exchange: ${EX}`,
				'Link: https://example.com/scarf',
				'Price: about $30'
			].join('\n')
		);
		expect(parseGivingRow(text)).toEqual(row);
	});

	it('keeps the giver’s own note as free text above the lines', () => {
		const text = formatGivingRow({
			...emptyGivingRow(),
			notes: 'Ask Joe which size',
			wishlistId: W,
			itemId: 'i/x'
		});
		expect(text).toBe(`Ask Joe which size\n\nWishlist: ${W}\nItem id: i/x`);
		expect(parseGivingRow(text).notes).toBe('Ask Joe which size');
	});

	it('reads only well-formed ids, and the first of a repeated line', () => {
		const row = parseGivingRow(
			'Wishlist: not-a-list\nItem id: i/one\nItem id: i/two\nExchange: l/ok_EX'
		);
		expect(row.wishlistId).toBe(null);
		expect(row.itemId).toBe('i/one');
		expect(row.exchangeId).toBe('l/ok_EX');
	});

	it('reads a claim’s stage (GH #226) and writes it back in place', () => {
		const text = `Wrapped in the blue paper\n\nWishlist: ${W}\nItem id: i/x\nClaim: i/c1\nPrice: $5\nStage: wrapped`;
		const row = parseGivingRow(text);
		expect(row).toMatchObject({
			notes: 'Wrapped in the blue paper',
			claimId: 'i/c1',
			stage: 'wrapped',
			extra: []
		});
		expect(formatGivingRow(row)).toBe(text);
	});

	it('reads a stage in any case, and keeps one it doesn’t know', () => {
		expect(parseGivingRow('Claim: i/c1\nStage: Bought').stage).toBe('bought');
		const odd = 'Claim: i/c1\nStage: engraved';
		expect(parseGivingRow(odd).stage).toBe(null);
		expect(formatGivingRow(parseGivingRow(odd))).toBe(odd);
	});

	it('never drops a giver’s own words that look like a line it knows', () => {
		const row = parseGivingRow('Person: ask Joe at the shop\nClaim: i/c1\nStage: bought');
		expect(row).toMatchObject({ personId: null, claimId: 'i/c1', stage: 'bought' });
		expect(formatGivingRow({ ...row, stage: 'arrived' })).toContain('Person: ask Joe at the shop');
	});

	it('tells the kinds of row apart (GH #226)', () => {
		/** @param {string} text */
		const kind = (text) => givingRowKind(parseGivingRow(text));
		expect(kind(`Wishlist: ${W}\nItem id: i/x`)).toBe('maybe');
		expect(kind(`Wishlist: ${W}\nItem id: i/x\nClaim: i/c1`)).toBe('claim');
		expect(kind(`Person: ${W}\nStage: bought`)).toBe('gift');
		expect(kind('Person: i/partner')).toBe('gift');
		expect(kind('Kind: person')).toBe('person');
		expect(kind(`Kind: person\nWishlist: ${W}`)).toBe('person');
		expect(kind('Milk')).toBe(null);
		expect(kind(`Wishlist: ${W}`)).toBe(null);
	});
});
