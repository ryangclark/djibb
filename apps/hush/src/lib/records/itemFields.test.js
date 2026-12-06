import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
	parseItemFields,
	formatItemFields,
	emptyItemFields
} from './itemFields.js';

describe('parseItemFields', () => {
	it('reads the ADR 0001 example', () => {
		const text =
			'Size M, any colour but orange.\n\nLink: https://example.com/scarf\nLink: https://example.org/scarf\nPrice: about $30';
		expect(parseItemFields(text)).toEqual({
			notes: 'Size M, any colour but orange.',
			links: ['https://example.com/scarf', 'https://example.org/scarf'],
			price: 'about $30',
			extra: []
		});
	});

	it('reads an empty or missing description as empty fields', () => {
		expect(parseItemFields('')).toEqual(emptyItemFields());
		expect(parseItemFields(undefined)).toEqual(emptyItemFields());
	});

	it('keeps a second Price line rather than losing it', () => {
		const parsed = parseItemFields('Price: $10\nPrice: $12');
		expect(parsed.price).toBe('$10');
		expect(formatItemFields(parsed)).toBe('Price: $10\nPrice: $12');
	});

	it('survives a djibb.com hand edit: odd case, CRLF, unknown keys', () => {
		const edited =
			'Blue please\r\n\r\nlink:  https://a \r\nColour: navy\r\nPRICE : $5 \r\n';
		const parsed = parseItemFields(edited);
		expect(parsed).toEqual({
			notes: 'Blue please\n\nColour: navy',
			links: ['https://a'],
			price: '$5',
			extra: []
		});
		expect(formatItemFields(parsed)).toBe(
			'Blue please\n\nColour: navy\n\nLink: https://a\nPrice: $5'
		);
	});
});

describe('formatItemFields', () => {
	it('writes notes, links in order, then price', () => {
		expect(
			formatItemFields({
				notes: 'n',
				links: ['a', 'b'],
				price: '$3',
				extra: []
			})
		).toBe('n\n\nLink: a\nLink: b\nPrice: $3');
	});

	it('drops blank links and a blank price, and flattens line breaks in values', () => {
		expect(
			formatItemFields({
				notes: '',
				links: ['  ', 'a\nb'],
				price: ' ',
				extra: []
			})
		).toBe('Link: a b');
	});

	it('accepts fields without `extra`', () => {
		expect(formatItemFields({ notes: 'n', links: [], price: '' })).toBe('n');
	});
});

const line = fc
	.string({ maxLength: 25 })
	.map((s) => s.replace(/[\r\n]/g, ' ').trim())
	.filter((s) => s.length > 0);

/** Notes as Hush's notes box keeps them, including colon lines that aren't keys. */
const notes = fc
	.array(
		fc.oneof(
			line,
			line.map((v) => `Size: ${v}`),
			fc.constant('Pickup at 10:30'),
			fc.constant('https://example.com/x')
		),
		{ maxLength: 4 }
	)
	.map((ls) => ls.join('\n').trim())
	.filter((n) => {
		const p = parseItemFields(n);
		return p.notes === n && p.links.length === 0 && p.price === '';
	});

const itemFields = fc.record({
	notes,
	links: fc.array(line, { maxLength: 4 }),
	price: fc.oneof(fc.constant(''), line),
	extra: fc.constant([])
});

describe('ItemFields properties', () => {
	it('parse ∘ format is the identity on well-formed fields', () => {
		fc.assert(
			fc.property(itemFields, (f) => {
				expect(parseItemFields(formatItemFields(f))).toEqual(f);
			})
		);
	});

	it('format ∘ parse is the identity on descriptions Hush wrote', () => {
		fc.assert(
			fc.property(itemFields, (f) => {
				const text = formatItemFields(f);
				expect(formatItemFields(parseItemFields(text))).toBe(text);
			})
		);
	});
});
