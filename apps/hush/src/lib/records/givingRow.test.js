// @ts-check
import { describe, expect, it } from 'vitest';
import { emptyGivingRow, formatGivingRow, parseGivingRow } from './givingRow.js';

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

	it('keeps a gift tracker’s `Stage:` line (GH #226) in place through a rewrite', () => {
		const later = `Wrapped in the blue paper\n\nWishlist: ${W}\nItem id: i/x\nStage: wrapped`;
		const row = parseGivingRow(later);
		expect(row.notes).toBe('Wrapped in the blue paper');
		expect(row.extra).toEqual([{ key: 'Stage', value: 'wrapped' }]);
		expect(formatGivingRow(row)).toBe(later);
	});
});
