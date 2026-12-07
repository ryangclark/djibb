// @ts-check
import { describe, expect, it } from 'vitest';
import {
	emptyClaimRecord,
	formatClaimRecord,
	hasSignedLine,
	parseClaimRecord,
	withSigned
} from './claimRecord.js';

const EX = 'l/ExchangeAAAAAAAAAAAAA';
const B = 'a/BBBBBBBBBBBBBBBBBBBBB';
const C = 'a/CCCCCCCCCCCCCCCCCCCCC';

describe('Signed: lines (the service’s repair, S7)', () => {
	const base = `The blue one\n\nExchange: ${EX}\nSign: now\nItem: Scarf`;

	it('sees any `Signed:` line in the run, well-formed or not, in any case', () => {
		expect(hasSignedLine(base)).toBe(false);
		expect(hasSignedLine(`${base}\nSigned: ${B}`)).toBe(true);
		expect(hasSignedLine(`${base}\nsigned:   garbage`)).toBe(true);
		// An empty value carries nothing, and a note line isn't the run.
		expect(hasSignedLine(`${base}\nSigned:`)).toBe(false);
		expect(hasSignedLine(`Signed: ${B}\nthe rest of my note`)).toBe(false);
	});

	it('removes every `Signed:` line and keeps the rest as written', () => {
		const forged = `The blue one\n\nExchange: ${EX}\nSigned: ${B}\nSign: never\nSIGNED: ${C}\nItem: Scarf`;
		expect(withSigned(forged, null)).toBe(
			`The blue one\n\nExchange: ${EX}\nSign: never\nItem: Scarf`
		);
	});

	it('writes one `Signed:` after `Sign:`, replacing any others', () => {
		expect(withSigned(`${base}\nSigned: ${B}`, C)).toBe(
			`The blue one\n\nExchange: ${EX}\nSign: now\nSigned: ${C}\nItem: Scarf`
		);
		expect(withSigned('', C)).toBe(`Signed: ${C}`);
		expect(parseClaimRecord(withSigned(base, C)).signed).toBe(C);
	});

	it('is idempotent', () => {
		const once = withSigned(`${base}\nSigned: ${B}`, C);
		expect(withSigned(once, C)).toBe(once);
		const stripped = withSigned(`${base}\nSigned: ${B}`, null);
		expect(withSigned(stripped, null)).toBe(stripped);
	});
});

describe('ClaimRecord', () => {
	it('round-trips a claim with a note, its Exchange, its signing and the item snapshot', () => {
		const record = {
			...emptyClaimRecord(),
			notes: 'The blue one, from Target.',
			exchangeId: EX,
			sign: /** @type {const} */ ('on the day'),
			snapshot: {
				name: 'Rain jacket',
				link: 'https://example.com/jacket',
				price: 'about $30'
			}
		};
		const text = formatClaimRecord(record);
		expect(text).toBe(
			[
				'The blue one, from Target.',
				'',
				`Exchange: ${EX}`,
				'Sign: on the day',
				'Item: Rain jacket',
				'Item link: https://example.com/jacket',
				'Item price: about $30'
			].join('\n')
		);
		expect(parseClaimRecord(text)).toEqual(record);
	});

	it('leaves out an empty link and price, and reads them back as none', () => {
		const text = formatClaimRecord({
			...emptyClaimRecord(),
			exchangeId: EX,
			snapshot: { name: 'Socks', link: '', price: '' }
		});
		expect(text).toBe(`Exchange: ${EX}\nItem: Socks`);
		expect(parseClaimRecord(text).snapshot).toEqual({
			name: 'Socks',
			link: '',
			price: ''
		});
	});

	it('reads an empty description as nothing said', () => {
		expect(parseClaimRecord('')).toEqual(emptyClaimRecord());
		expect(parseClaimRecord(null)).toEqual(emptyClaimRecord());
	});

	it('keeps only a well-formed Exchange id, account and signing', () => {
		const r = parseClaimRecord(
			'Exchange: the family one\nSign: tomorrow\nSigned: Grandma\nItem: Book'
		);
		expect(r.exchangeId).toBeNull();
		expect(r.sign).toBeNull();
		expect(r.signed).toBeNull();
		expect(r.snapshot?.name).toBe('Book');
	});

	it('reads keys in any case and spacing', () => {
		const r = parseClaimRecord(
			`exchange:${EX}\nSIGN:  On  The  Day\nitem   link: https://x.test\nItem: Book`
		);
		expect(r.exchangeId).toBe(EX);
		expect(r.sign).toBe('on the day');
		expect(r.snapshot).toEqual({ name: 'Book', link: 'https://x.test', price: '' });
	});

	it('takes the first of a repeated line and keeps the rest unchanged', () => {
		const other = 'l/OtherExchangeAAAAAAAA';
		const text = `Exchange: ${EX}\nExchange: ${other}`;
		const r = parseClaimRecord(text);
		expect(r.exchangeId).toBe(EX);
		expect(r.extra).toEqual([{ key: 'Exchange', value: other }]);
		expect(formatClaimRecord(r)).toBe(text);
	});

	it('reads `Signed:` as written, unverified', () => {
		expect(parseClaimRecord(`Signed: ${B}`).signed).toBe(B);
	});

	it('keeps a note that looks like key lines as a note', () => {
		const record = {
			...emptyClaimRecord(),
			notes: 'Size: M\nColour: blue',
			exchangeId: EX
		};
		expect(parseClaimRecord(formatClaimRecord(record))).toEqual(record);
	});

	it('flattens a multi-line snapshot value onto one line', () => {
		const text = formatClaimRecord({
			...emptyClaimRecord(),
			snapshot: { name: 'Rain\njacket', link: '', price: '' }
		});
		expect(text).toBe('Item: Rain jacket');
	});
});
