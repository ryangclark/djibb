import { describe, it, expect } from 'vitest';
import { hasHushMarker, hushMarkerKinds, withHushMarker } from './hushMarker.js';

describe('hushMarkerKinds', () => {
	it('lists every marker kind, lower-cased', () => {
		expect(hushMarkerKinds('Notes\nHush: Wishlist\n hush :exchange ')).toEqual([
			'wishlist',
			'exchange'
		]);
		expect(hushMarkerKinds(null)).toEqual([]);
	});
});

describe('HushMarker', () => {
	it('finds the marker line in a List description', () => {
		expect(hasHushMarker('Hush: wishlist', 'wishlist')).toBe(true);
		expect(hasHushMarker('Kept by Hush.\n\nHush: wishlist', 'wishlist')).toBe(
			true
		);
	});

	it('finds it on its own line anywhere, whatever is edited around it', () => {
		expect(hasHushMarker('My birthday list\nHush: wishlist', 'wishlist')).toBe(
			true
		);
		expect(hasHushMarker('Hush: wishlist\nthanks', 'wishlist')).toBe(true);
		expect(
			hasHushMarker('Kept by Hush.\n\nHush: wishlist\n\nfor 2027', 'wishlist')
		).toBe(true);
	});

	it('is tolerant of case and spacing', () => {
		expect(
			hasHushMarker('notes\r\n\r\n hush :  Wishlist  \r\n', 'wishlist')
		).toBe(true);
	});

	it('does not match another kind, a marker inside a sentence, or no description', () => {
		expect(hasHushMarker('Hush: maybe', 'wishlist')).toBe(false);
		expect(hasHushMarker('I said Hush: wishlist to myself', 'wishlist')).toBe(
			false
		);
		expect(hasHushMarker('Hush: wishlists', 'wishlist')).toBe(false);
		expect(hasHushMarker(undefined, 'wishlist')).toBe(false);
	});

	it('adds the marker under the notes, once', () => {
		expect(withHushMarker('Kept by Hush.', 'wishlist')).toBe(
			'Kept by Hush.\n\nHush: wishlist'
		);
		expect(withHushMarker('Hush: wishlist\nthanks', 'wishlist')).toBe(
			'Hush: wishlist\nthanks'
		);
		expect(withHushMarker('', 'wishlist')).toBe('Hush: wishlist');
	});
});
