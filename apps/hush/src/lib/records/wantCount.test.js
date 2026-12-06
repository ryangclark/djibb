import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { QuantitySchema } from '@djibb/protocol/list';
import {
	readWant,
	writeWant,
	isReceived,
	markReceived,
	newQuantity
} from './wantCount.js';

describe('want-count (ADR 0001)', () => {
	it('a new item wants one', () => {
		expect(newQuantity()).toEqual({
			target_value: 1,
			max_value: 1,
			value: 0,
			unit: ''
		});
		expect(readWant(newQuantity())).toEqual({ count: 1 });
	});

	it('a fixed count of N is target_value N, max_value N', () => {
		expect(writeWant(newQuantity(), { count: 2 })).toEqual({
			target_value: 2,
			max_value: 2,
			value: 0,
			unit: ''
		});
	});

	it('open-ended leaves out max_value and stores target_value 1', () => {
		const q = writeWant(newQuantity(), { count: null });
		expect(q).toEqual({ target_value: 1, value: 0, unit: '' });
		expect(readWant(q)).toEqual({ count: null });
	});

	it('reads "no max" as open-ended, whatever made the item', () => {
		expect(readWant({ target_value: 1, value: 0, unit: 'bool' })).toEqual({
			count: null
		});
	});

	it('keeps the unit and min_value it was given', () => {
		expect(
			writeWant(
				{ target_value: 1, value: 0, unit: 'bool', min_value: 0 },
				{ count: 3 }
			)
		).toEqual({
			target_value: 3,
			max_value: 3,
			value: 0,
			unit: 'bool',
			min_value: 0
		});
	});
});

describe("the owner's taken mark (ADR 0004)", () => {
	it('marked received is value = target_value', () => {
		const q = markReceived(writeWant(newQuantity(), { count: 2 }), true);
		expect(q.value).toBe(2);
		expect(isReceived(q)).toBe(true);
		expect(isReceived(markReceived(q, false))).toBe(false);
		expect(markReceived(q, false).value).toBe(0);
	});

	it('an open-ended item marked received is value 1', () => {
		const q = markReceived(writeWant(newQuantity(), { count: null }), true);
		expect(q).toEqual({ target_value: 1, value: 1, unit: '' });
	});

	it('changing the count keeps the mark', () => {
		const marked = markReceived(newQuantity(), true);
		expect(isReceived(writeWant(marked, { count: 4 }))).toBe(true);
		expect(isReceived(writeWant(marked, { count: null }))).toBe(true);
		expect(isReceived(writeWant(newQuantity(), { count: 4 }))).toBe(false);
	});

	it('agrees with djibb.com’s checkbox: received only when value === target_value', () => {
		expect(isReceived({ target_value: 2, value: 3, unit: '' })).toBe(false);
		expect(isReceived({ target_value: 2, value: 2, unit: '' })).toBe(true);
		expect(isReceived({ target_value: 0, value: 0, unit: '' })).toBe(true);
	});
});

describe('want-count properties', () => {
	const want = fc.record({
		count: fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 99 }))
	});

	it('read ∘ write is the identity, and every Quantity it writes is valid', () => {
		fc.assert(
			fc.property(want, fc.boolean(), (w, received) => {
				const q = writeWant(markReceived(newQuantity(), received), w);
				expect(readWant(q)).toEqual(w);
				expect(isReceived(q)).toBe(received);
				expect(QuantitySchema.safeParse(q).success).toBe(true);
			})
		);
	});
});
