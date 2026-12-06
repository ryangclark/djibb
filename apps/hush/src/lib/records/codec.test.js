import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { readRecord, writeRecord, normaliseNotes } from './codec.js';

/** Recognises `Link` and `Price`, any case, like ItemFields does. */
const recognise = (/** @type {string} */ key) =>
	/** @type {Record<string, string>} */ ({ link: 'Link', price: 'Price' })[
		key.toLowerCase()
	] ?? null;

/** @param {import('./codec.js').RawRecord} r */
const write = (r) => writeRecord(r, recognise);

describe('readRecord', () => {
	it('splits notes from a trailing run of recognised keys', () => {
		const text =
			'Size M, any colour but orange.\n\nLink: https://a.example\nPrice: about $30';
		expect(readRecord(text, recognise)).toEqual({
			notes: 'Size M, any colour but orange.',
			fields: [
				{ key: 'Link', value: 'https://a.example' },
				{ key: 'Price', value: 'about $30' }
			]
		});
	});

	it('reads a description that is only key lines', () => {
		expect(readRecord('Link: x', recognise)).toEqual({
			notes: '',
			fields: [{ key: 'Link', value: 'x' }]
		});
	});

	it('treats text with no key lines as notes', () => {
		expect(readRecord('just notes\nmore', recognise)).toEqual({
			notes: 'just notes\nmore',
			fields: []
		});
	});

	it('reads an empty or missing description', () => {
		expect(readRecord('', recognise)).toEqual({ notes: '', fields: [] });
		expect(readRecord(undefined, recognise)).toEqual({ notes: '', fields: [] });
	});

	it('tolerates CRLF, key case, extra blank lines and trailing spaces', () => {
		const text =
			'Notes here  \r\n\r\n\r\n  link :  https://a  \r\n\r\nPRICE:$5   \r\n\r\n';
		expect(readRecord(text, recognise)).toEqual({
			notes: 'Notes here',
			fields: [
				{ key: 'Link', value: 'https://a' },
				{ key: 'Price', value: '$5' }
			]
		});
	});

	it('keeps colon lines that are not keys in the notes', () => {
		const text = 'Size: M\nPickup at 10:30\n\nLink: x';
		expect(readRecord(text, recognise)).toEqual({
			notes: 'Size: M\nPickup at 10:30',
			fields: [{ key: 'Link', value: 'x' }]
		});
	});

	it('keeps a lone unknown key paragraph in the notes', () => {
		expect(readRecord('Size: M\n\nLink: x', recognise)).toEqual({
			notes: 'Size: M',
			fields: [{ key: 'Link', value: 'x' }]
		});
	});

	it('keeps a recognised key inside the notes when it is not part of the trailing run', () => {
		const text =
			'see Link: x for details\nLink: y\nthen more notes\n\nPrice: 3';
		expect(readRecord(text, recognise)).toEqual({
			notes: 'see Link: x for details\nLink: y\nthen more notes',
			fields: [{ key: 'Price', value: '3' }]
		});
	});

	it('needs a blank line between notes and the trailing run', () => {
		expect(readRecord('hi\nLink: x\n\nPrice: 3', recognise)).toEqual({
			notes: 'hi\nLink: x',
			fields: [{ key: 'Price', value: '3' }]
		});
	});

	it('moves unknown keys in the trailing run to the notes, verbatim', () => {
		const text = 'notes\n\nLink: a\nColour:  red  \nPrice: 3';
		expect(readRecord(text, recognise)).toEqual({
			notes: 'notes\n\nColour:  red',
			fields: [
				{ key: 'Link', value: 'a' },
				{ key: 'Price', value: '3' }
			]
		});
	});

	it('does not mistake a URL line for a key', () => {
		expect(readRecord('https://a.example\n\nPrice: 3', recognise)).toEqual({
			notes: 'https://a.example',
			fields: [{ key: 'Price', value: '3' }]
		});
	});

	it('accepts a recognised key with no space after the colon', () => {
		expect(readRecord('Link:https://a', recognise).fields).toEqual([
			{ key: 'Link', value: 'https://a' }
		]);
	});

	it('drops recognised keys with an empty value', () => {
		expect(readRecord('n\n\nLink:\nPrice: 2', recognise)).toEqual({
			notes: 'n',
			fields: [{ key: 'Price', value: '2' }]
		});
	});
});

describe('writeRecord', () => {
	it('writes notes, a blank line, then the key lines', () => {
		expect(
			write({
				notes: 'Size M',
				fields: [
					{ key: 'Link', value: 'a' },
					{ key: 'Price', value: '$3' }
				]
			})
		).toBe('Size M\n\nLink: a\nPrice: $3');
	});

	it('writes just notes, or just keys', () => {
		expect(write({ notes: 'n', fields: [] })).toBe('n');
		expect(
			write({ notes: '', fields: [{ key: 'Link', value: 'a' }] })
		).toBe('Link: a');
		expect(write({ notes: '', fields: [] })).toBe('');
	});
});

describe('notes that look like fields', () => {
	it('keeps a trailing notes paragraph that starts with a known key out of the fields', () => {
		const r = {
			notes: 'Wanted:\n\nLink: none yet',
			fields: [{ key: 'Link', value: 'https://real' }]
		};
		const text = write(r);
		expect(text).toBe('Wanted:\n\nLink: none yet\n---\nLink: https://real');
		expect(readRecord(text, recognise)).toEqual(r);
	});

	it('keeps notes that end in a key line as notes when there are no fields', () => {
		const r = { notes: 'x\n\nPrice: ask me', fields: [] };
		const text = write(r);
		expect(text).toBe('x\n\nPrice: ask me\n---');
		expect(readRecord(text, recognise)).toEqual(r);
	});

	it('writes plainly when there is nothing to confuse', () => {
		expect(write({ notes: 'Size: M', fields: [{ key: 'Link', value: 'a' }] })).toBe(
			'Size: M\n\nLink: a'
		);
	});
});

// ---- properties ----

const KEYS = ['Link', 'Price'];

/** One line of notes: anything single-line, colon lines included. */
const noteLine = fc
	.oneof(
		fc.string({ maxLength: 30 }),
		// Colon lines that aren't recognised keys.
		fc
			.tuple(
				fc.constantFrom('Size', 'Note', 'Colour', 'Pickup at 10', 'http'),
				fc.string({ maxLength: 20 })
			)
			.map(([k, v]) => `${k}: ${v}`),
		fc.constant('https://example.com/x')
	)
	.map((s) => s.replace(/[\r\n]/g, ' '));

/**
 * Well-formed notes: what Hush's own notes box can produce and read back as
 * the same notes. Trimmed, LF only, and not themselves ending in a run of
 * recognised keys (which a reader can't tell apart from fields).
 */
const notes = fc
	.array(noteLine, { maxLength: 5 })
	.map((lines) => lines.join('\n').trim())
	.filter((n) => {
		const r = readRecord(n, recognise);
		return r.fields.length === 0 && r.notes === n;
	});

const value = fc
	.string({ minLength: 1, maxLength: 30 })
	.map((s) => s.replace(/[\r\n]/g, ' ').trim())
	.filter((s) => s.length > 0);

const field = fc.record({ key: fc.constantFrom(...KEYS), value });

const record = fc.record({ notes, fields: fc.array(field, { maxLength: 5 }) });

/** Hand-edited text: random lines mixing notes, keys in any case, blanks, CRLF. */
const handLine = fc.oneof(
	fc.string({ maxLength: 20 }),
	fc.constant(''),
	fc.constant('   '),
	fc
		.tuple(
			fc.constantFrom(
				'Link',
				'link',
				'LINK',
				' Price ',
				'price',
				'Colour',
				'Size',
				'Note'
			),
			fc.constantFrom(':', ' :', ':  '),
			fc.string({ maxLength: 15 }),
			fc.constantFrom('', ' ', '  \t')
		)
		.map(([k, c, v, t]) => `${k}${c}${v}${t}`)
);
const handText = fc
	.tuple(fc.array(handLine, { maxLength: 12 }), fc.constantFrom('\n', '\r\n'))
	.map(([lines, eol]) => lines.map((l) => l.replace(/[\r\n]/g, ' ')).join(eol));

/** @param {string} s */
const squash = (s) => s.trim().toLowerCase().replace(/\s+/g, '');

/** Any notes at all, including lines that look exactly like fields. */
const anyNotes = fc
	.array(
		fc.oneof(
			fc.string({ maxLength: 20 }),
			fc.constant(''),
			fc.constant('---'),
			fc
				.tuple(
					fc.constantFrom('Link', 'price', 'Size', 'Wanted'),
					fc.constantFrom(':', ': '),
					fc.string({ maxLength: 10 })
				)
				.map(([k, c, v]) => `${k}${c}${v}`)
		),
		{ maxLength: 6 }
	)
	.map((lines) => normaliseNotes(lines.map((l) => l.replace(/[\r\n]/g, ' ')).join('\n')));

describe('codec properties', () => {
	it('read ∘ write gives back any notes and fields, even notes that look like fields', () => {
		fc.assert(
			fc.property(anyNotes, fc.array(field, { maxLength: 4 }), (n, fields) => {
				const r = { notes: n, fields };
				expect(readRecord(write(r), recognise)).toEqual(r);
			})
		);
	});

	it('read ∘ write is the identity on well-formed records', () => {
		fc.assert(
			fc.property(record, (r) => {
				expect(readRecord(write(r), recognise)).toEqual(r);
			})
		);
	});

	it('write ∘ read is the identity on text Hush wrote', () => {
		fc.assert(
			fc.property(record, (r) => {
				const text = write(r);
				expect(write(readRecord(text, recognise))).toBe(text);
			})
		);
	});

	it('reading is stable on hand-edited text: read ∘ write ∘ read = read', () => {
		fc.assert(
			fc.property(handText, (text) => {
				const once = readRecord(text, recognise);
				expect(readRecord(write(once), recognise)).toEqual(once);
			})
		);
	});

	it('loses nothing: every non-blank hand-edited line survives a read and write', () => {
		fc.assert(
			fc.property(handText, (text) => {
				const out = write(readRecord(text, recognise))
					.split('\n')
					.map(squash);
				for (const line of text.split(/\r?\n/)) {
					const s = squash(line);
					if (!s) continue;
					// An empty recognised key carries nothing; it may go.
					if (/^(link|price):$/.test(s)) continue;
					expect(out).toContain(s);
				}
			})
		);
	});
});
