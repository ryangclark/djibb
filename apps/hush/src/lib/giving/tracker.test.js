// @ts-check
import { describe, expect, it } from 'vitest';
import { claimStages, givingRows, offListGifts, stageWrites, trackerPeople } from './givingList.js';

const L = 'l/GivingAAAAAAAAAAAAAAAA';
const W = 'l/WishlistAAAAAAAAAAAAA';
const NOW = new Date('2027-12-01T12:00:00Z');
const honey = {
	claimId: 'i/claim1',
	name: 'Honey',
	forName: 'Dad',
	wishlistId: W,
	itemId: 'i/honey',
	exchangeId: 'l/Christmas',
	price: '$9'
};

/** @param {Record<string, any>[]} items @returns {Record<string, any>} */
const store = (...items) => ({
	[L]: { id: L, type: 'list', child_element_refs: items.map((i) => i.id) },
	...Object.fromEntries(items.map((i) => [i.id, i]))
});

/** @param {string} id @param {string} description @param {object} [o] */
const row = (id, description, o) => ({
	id,
	type: 'item',
	name: id,
	description,
	parent_element_ref: L,
	time_created: '2027-11-01T00:00:00Z',
	time_deleted: null,
	...o
});

/**
 * Apply `stageWrites` as djibb would.
 *
 * @param {Record<string, any>} data
 * @param {typeof honey} claim
 * @param {import('./stages.js').Stage | null} stage
 */
function apply(data, claim, stage) {
	const w = stageWrites(data, L, claim, stage, NOW);
	const next = { ...data };
	if (w.create && !next[w.create.id]) next[w.create.id] = w.create;
	if (w.restore) next[w.restore] = { ...next[w.restore], time_deleted: null };
	if (w.set) next[w.set.id] = { ...next[w.set.id], ...w.set.fields };
	return next;
}

describe('a claim’s stage (GH #226)', () => {
	it('is made at the claim row’s own id, moved, and cleared', () => {
		let data = apply(store(), honey, 'bought');
		expect(Object.keys(data)).toEqual([L, 'i/claim1']);
		expect(data['i/claim1'].name).toBe('Honey');
		expect(claimStages(data, L)).toEqual(new Map([['i/claim1', 'bought']]));
		data = apply(data, honey, 'arrived');
		expect(claimStages(data, L)).toEqual(new Map([['i/claim1', 'arrived']]));
		data = apply(data, honey, null);
		expect(claimStages(data, L)).toEqual(new Map());
		expect(stageWrites(store(), L, honey, null, NOW)).toEqual({});
	});

	it('is per claim: two on one item don’t share', () => {
		let data = apply(store(), honey, 'wrapped');
		data = apply(data, { ...honey, claimId: 'i/claim2' }, 'bought');
		expect(claimStages(data, L)).toEqual(
			new Map([
				['i/claim1', 'wrapped'],
				['i/claim2', 'bought']
			])
		);
	});

	it('keeps the note, and replaces a stage it can’t read', () => {
		const data = apply(
			store(row('i/claim1', 'In the attic\n\nClaim: i/claim1\nStage: engraved')),
			honey,
			'given'
		);
		expect(data['i/claim1'].description).toBe('In the attic\n\nClaim: i/claim1\nStage: given');
	});

	it('brings back a row archived on djibb.com', () => {
		const data = apply(
			store(row('i/claim1', 'Claim: i/claim1\nStage: bought', { time_deleted: NOW.toISOString() })),
			honey,
			'arrived'
		);
		expect(claimStages(data, L)).toEqual(new Map([['i/claim1', 'arrived']]));
	});

	it('never reads as a Maybe, nor hides one', () => {
		const data = apply(store(), honey, 'bought');
		expect(givingRows(data, L)).toEqual([]);
		const both = store(
			data['i/claim1'],
			row('i/maybe', `Wishlist: ${W}\nItem id: i/honey`, { time_created: '2027-12-02T00:00:00Z' })
		);
		expect(givingRows(both, L).map((r) => r.id)).toEqual(['i/maybe']);
	});
});

describe('off-list gifts and people (GH #226)', () => {
	const data = store(
		row('i/partner', 'Kind: person'),
		row('i/socks', 'Person: i/partner\nStage: bought'),
		row('i/dad', `Kind: person\nWishlist: ${W}`),
		row('i/hat?', `Person: ${W}`)
	);

	it('are told apart, and neither is a Maybe', () => {
		expect(offListGifts(data, L).map((g) => [g.id, g.record.personId, g.record.stage])).toEqual([
			['i/hat?', W, null],
			['i/socks', 'i/partner', 'bought']
		]);
		expect(givingRows(data, L)).toEqual([]);
	});

	it('people come in the List’s own order', () => {
		expect(trackerPeople(data, L).map((p) => p.id)).toEqual(['i/partner', 'i/dad']);
		const reordered = { ...data, [L]: { ...data[L], child_element_refs: ['i/dad', 'i/partner'] } };
		expect(trackerPeople(reordered, L).map((p) => p.id)).toEqual(['i/dad', 'i/partner']);
	});
});
