// @ts-check
import { describe, expect, it } from 'vitest';
import {
	claimRows,
	claimsSectionOf,
	myClaimIds,
	newClaimItem,
	rememberClaim,
	snapshotOf
} from './claims.js';
import { parseClaimRecord } from '$lib/records/claimRecord.js';
import { emptyItemFields } from '$lib/records/itemFields.js';
import { MemoryStorage } from '$lib/auth/memoryStorage.test-helper.js';

const CLAIMS = 'l/ClaimsAAAAAAAAAAAAAA';
const EX = 'l/ExchangeAAAAAAAAAAAAA';
const W = 'l/WishlistAAAAAAAAAAAAA';

/** A synced Claims(W) store with one row of each kind. */
function store() {
	return {
		[CLAIMS]: { id: CLAIMS, type: 'list', child_element_refs: ['g/claims', 'g/sugg'] },
		'g/claims': {
			id: 'g/claims',
			type: 'group',
			name: 'Claims',
			child_element_refs: ['i/c1', 'i/c2', 'i/c3', 'i/gone']
		},
		'g/sugg': {
			id: 'g/sugg',
			type: 'group',
			name: 'Suggestions',
			child_element_refs: ['i/s1']
		},
		// Stored out of order on purpose: rows read oldest first.
		'i/c2': {
			id: 'i/c2',
			type: 'item',
			name: 'i/scarf',
			description: '',
			parent_element_ref: 'g/claims',
			time_created: '2026-12-02T00:00:00Z',
			value: { target_value: 1, value: 0, unit: '' }
		},
		'i/c1': {
			id: 'i/c1',
			type: 'item',
			name: 'i/scarf',
			description: `Blue\n\nExchange: ${EX}\nItem: Scarf`,
			parent_element_ref: 'g/claims',
			time_created: '2026-12-01T00:00:00Z',
			value: { target_value: 1, value: 1, unit: '' }
		},
		'i/c3': {
			id: 'i/c3',
			type: 'item',
			name: 'i/book',
			description: '',
			parent_element_ref: 'g/claims',
			time_created: '2026-12-03T00:00:00Z',
			value: { value: 'x' }
		},
		'i/gone': {
			id: 'i/gone',
			type: 'item',
			name: 'i/book',
			description: '',
			parent_element_ref: 'g/claims',
			time_created: '2026-12-04T00:00:00Z',
			value: { target_value: 1, value: 1, unit: '' },
			time_deleted: '2026-12-06T00:00:00Z'
		},
		'i/s1': {
			id: 'i/s1',
			type: 'item',
			name: 'A suggestion',
			description: '',
			parent_element_ref: 'g/sugg',
			time_created: '2026-12-01T00:00:00Z',
			value: { value: 1 }
		}
	};
}

describe('claimRows', () => {
	it('reads the live rows of the Claims section only, counts as numbers', () => {
		const rows = claimRows(store(), CLAIMS);
		expect(rows.map((r) => [r.id, r.itemId, r.count])).toEqual([
			['i/c1', 'i/scarf', 1],
			['i/c2', 'i/scarf', 0],
			['i/c3', 'i/book', 0]
		]);
		expect(rows[0].record.notes).toBe('Blue');
		expect(rows[0].record.exchangeId).toBe(EX);
	});

	it('reads a row the section’s child list doesn’t name yet (djibb doesn’t re-send the section, GH #206)', () => {
		const data = /** @type {Record<string, any>} */ (store());
		data['g/claims'].child_element_refs = ['i/c1'];
		expect(claimRows(data, CLAIMS).map((r) => r.id)).toEqual(['i/c1', 'i/c2', 'i/c3']);
	});

	it('reads nothing before the section has synced', () => {
		expect(claimRows({}, CLAIMS)).toEqual([]);
		expect(claimsSectionOf({}, CLAIMS)).toBeNull();
		expect(claimsSectionOf(store(), CLAIMS)).toBe('g/claims');
	});
});

describe('newClaimItem', () => {
	it('names the master item, points at W, and carries the note, Exchange, signing and snapshot', () => {
		const item = newClaimItem({
			id: 'i/new',
			sectionId: 'g/claims',
			wishlistId: W,
			itemId: 'i/scarf',
			count: 2,
			note: 'the blue one',
			exchangeId: EX,
			sign: 'on the day',
			snapshot: { name: 'Scarf', link: 'https://x.test', price: '$20' },
			now: new Date('2026-12-06T00:00:00Z')
		});
		expect(item).toMatchObject({
			id: 'i/new',
			type: 'item',
			name: 'i/scarf',
			parent_element_ref: 'g/claims',
			references_entity_id: W,
			value: { target_value: 1, value: 2, unit: '' },
			time_deleted: null
		});
		expect(parseClaimRecord(item.description)).toEqual({
			notes: 'the blue one',
			exchangeId: EX,
			sign: 'on the day',
			signed: null,
			snapshot: { name: 'Scarf', link: 'https://x.test', price: '$20' },
			extra: []
		});
	});

	it('claims at least one', () => {
		const item = newClaimItem({
			id: 'i/new',
			sectionId: 'g/claims',
			wishlistId: W,
			itemId: 'i/scarf',
			count: 0,
			note: '',
			exchangeId: EX,
			sign: 'now',
			snapshot: { name: 'Scarf', link: '', price: '' },
			now: new Date()
		});
		expect(item.value.value).toBe(1);
	});
});

describe('snapshotOf', () => {
	it('keeps the name, the main link and the price', () => {
		expect(
			snapshotOf({
				id: 'i/a',
				name: ' Scarf ',
				description: '',
				fields: { ...emptyItemFields(), links: ['https://a.test', 'https://b.test'], price: '$5' },
				want: { count: 1 },
				quantity: { target_value: 1, value: 0, unit: '' },
				received: false
			})
		).toEqual({ name: 'Scarf', link: 'https://a.test', price: '$5' });
	});
});

describe('my claim ids', () => {
	it('remembers this device’s claims per account, and survives junk', () => {
		const storage = new MemoryStorage();
		expect(myClaimIds(storage, 'a/b')).toEqual(new Set());
		rememberClaim(storage, 'a/b', 'i/c1');
		rememberClaim(storage, 'a/b', 'i/c1');
		rememberClaim(storage, 'a/b', 'i/c2');
		expect(myClaimIds(storage, 'a/b')).toEqual(new Set(['i/c1', 'i/c2']));
		expect(myClaimIds(storage, 'a/other')).toEqual(new Set());
		storage.setItem('hush:claims:a/b', '{not json');
		expect(myClaimIds(storage, 'a/b')).toEqual(new Set());
	});
});
