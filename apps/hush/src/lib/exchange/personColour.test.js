import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PERSON_PALETTE, personColour, personColourName } from './personColour.js';

describe('personColour', () => {
	it('is the same for the same slot, every time', () => {
		expect(personColourName('i/AbC123xyz')).toBe(personColourName('i/AbC123xyz'));
		// Pinned: changing the hash or the palette's order recolours everyone.
		expect(['i/a', 'i/b', 'i/c', 'i/AbC123xyz'].map(personColourName)).toEqual([
			'lilac',
			'teal',
			'coral',
			'mint'
		]);
	});

	it('uses the whole palette across many slots', () => {
		const seen = new Set();
		for (let i = 0; i < 200; i++) seen.add(personColourName(`i/slot${i}`));
		expect([...seen].sort()).toEqual([...PERSON_PALETTE].sort());
	});

	it('is a CSS variable from the theme', () => {
		expect(personColour('i/x')).toMatch(/^var\(--color-[a-z]+\)$/);
	});

	it('names only colours app.css defines', () => {
		const css = readFileSync(new URL('../../app.css', import.meta.url), 'utf8');
		for (const name of PERSON_PALETTE) expect(css).toContain(`--color-${name}:`);
	});
});
