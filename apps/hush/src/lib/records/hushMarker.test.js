import { describe, it, expect } from 'vitest';
import { hasHushMarker, withHushMarker } from './hushMarker.js';

describe('HushMarker', () => {
	it('finds the marker line in a List description', () => {
		expect(hasHushMarker('Hush: wishlist', 'wishlist')).toBe(true);
		expect(hasHushMarker('Kept by Hush.\n\nHush: wishlist', 'wishlist')).toBe(
			true
		);
	});

	it('is tolerant of case and spacing', () => {
		expect(hasHushMarker('notes\r\n\r\n hush :  Wishlist  ', 'wishlist')).toBe(
			true
		);
	});

	it('does not match another kind, a marker in the notes, or no description', () => {
		expect(hasHushMarker('Hush: maybe', 'wishlist')).toBe(false);
		expect(hasHushMarker('I said\nHush: wishlist\nto myself', 'wishlist')).toBe(
			false
		);
		expect(hasHushMarker(undefined, 'wishlist')).toBe(false);
	});

	it('adds the marker under the notes, once', () => {
		expect(withHushMarker('Kept by Hush.', 'wishlist')).toBe(
			'Kept by Hush.\n\nHush: wishlist'
		);
		expect(withHushMarker('Kept by Hush.\n\nHush: wishlist', 'wishlist')).toBe(
			'Kept by Hush.\n\nHush: wishlist'
		);
		expect(withHushMarker('', 'wishlist')).toBe('Hush: wishlist');
	});
});
