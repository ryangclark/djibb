// @ts-check
import { describe, expect, it } from 'vitest';
import {
	claimQuantity,
	claimRows,
	claimsSectionOf,
	keepClaim,
	keptClaimIds,
	mineOf,
	myClaimIds,
	newClaimItem,
	pendingWrites,
	rememberClaim,
	signWhenLanded,
	snapshotOf,
	writtenCounts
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

describe('signWhenLanded (S7)', () => {
	const noSleep = async () => {};
	const notYet = Object.assign(new Error('not-found'), { reason: 'not-found' });

	it('asks again while the claim is still on its way to djibb, then stops', async () => {
		let calls = 0;
		const ok = await signWhenLanded(
			async () => {
				if (++calls < 3) throw notYet;
			},
			{ sleep: noSleep }
		);
		expect(ok).toBe(true);
		expect(calls).toBe(3);
	});

	it('gives up quietly: after its tries, or at once when the service is down', async () => {
		let calls = 0;
		expect(
			await signWhenLanded(
				async () => {
					calls++;
					throw notYet;
				},
				{ sleep: noSleep, delays: [1, 1] }
			)
		).toBe(false);
		expect(calls).toBe(3);
		calls = 0;
		expect(
			await signWhenLanded(
				async () => {
					calls++;
					throw new TypeError('Failed to fetch');
				},
				{ sleep: noSleep }
			)
		).toBe(false);
		expect(calls).toBe(1);
	});
});

describe('mineOf: which claims are mine (S7)', () => {
	it('the service’s answer is the truth for every row its log knows, plus what this screen just claimed', () => {
		const storage = new MemoryStorage();
		// The log knows i/cached and says it isn't mine: the cache can't overrule it.
		rememberClaim(storage, 'a/b', 'i/cached');
		const answer = { mine: ['i/c1', 'i/c2'], known: ['i/c1', 'i/c2', 'i/cached'] };
		expect(mineOf(answer, storage, 'a/b', new Set(['i/new']))).toEqual(
			new Set(['i/c1', 'i/c2', 'i/new'])
		);
	});

	it('a cached claim the log doesn’t know yet (still on its way to djibb) stays mine', () => {
		const storage = new MemoryStorage();
		rememberClaim(storage, 'a/b', 'i/fresh');
		const answer = { mine: ['i/c1'], known: ['i/c1'] };
		expect(mineOf(answer, storage, 'a/b', new Set())).toEqual(
			new Set(['i/c1', 'i/fresh'])
		);
	});

	it('without an answer (the service down), falls back to this device’s cache', () => {
		const storage = new MemoryStorage();
		rememberClaim(storage, 'a/b', 'i/cached');
		expect(mineOf(undefined, storage, 'a/b', new Set(['i/new']))).toEqual(
			new Set(['i/cached', 'i/new'])
		);
		expect(mineOf(undefined, storage, null, new Set())).toEqual(new Set());
	});
});

describe('the counts the viewer wrote (S8)', () => {
	it('writtenCounts: this screen’s writes, then the service’s answer, else unknown', () => {
		const mine = new Set(['i/a', 'i/b', 'i/c']);
		expect(
			writtenCounts(
				mine,
				{ 'i/a': 2, 'i/b': 1, 'i/other': 5 },
				new Map([['i/b', { count: 0, seq: 1 }]])
			)
		).toEqual(
			new Map([
				['i/a', 2],
				['i/b', 0],
				['i/c', null]
			])
		);
		expect(writtenCounts(mine, undefined, new Map())).toEqual(
			new Map([
				['i/a', null],
				['i/b', null],
				['i/c', null]
			])
		);
	});

	/** @param {string} id @param {number} count */
	const row = (id, count) => ({
		id,
		itemId: 'i/x',
		count,
		record: parseClaimRecord('')
	});

	it('pendingWrites: of writes made before the request, keeps one the row still reads, drops one rolled back or overwritten', () => {
		expect(
			pendingWrites(
				new Map([
					['i/a', { count: 0, seq: 1 }],
					['i/b', { count: 0, seq: 2 }],
					['i/gone', { count: 1, seq: 3 }]
				]),
				[row('i/a', 0), row('i/b', 1)],
				3
			)
		).toEqual(new Map([['i/a', { count: 0, seq: 1 }]]));
	});

	it('pendingWrites: a write made after the request was sent stays, even before the row shows it', () => {
		// The Unclaim (seq 2) resolved, but the row still reads 1; the reply
		// is to a request sent at seq 1. It can't speak for the Unclaim.
		const writes = new Map([
			['i/a', { count: 1, seq: 1 }],
			['i/b', { count: 0, seq: 2 }]
		]);
		expect(pendingWrites(writes, [row('i/a', 1), row('i/b', 1)], 1)).toEqual(writes);
		// A reply to a request sent after it may.
		expect(pendingWrites(writes, [row('i/a', 1), row('i/b', 1)], 2)).toEqual(
			new Map([['i/a', { count: 1, seq: 1 }]])
		);
	});

	it('“Still giving it” is remembered on this device, ids only, per account', () => {
		const storage = new MemoryStorage();
		expect(keptClaimIds(storage, 'a/may')).toEqual(new Set());
		keepClaim(storage, 'a/may', 'i/c1');
		keepClaim(storage, 'a/may', 'i/c1');
		expect(keptClaimIds(storage, 'a/may')).toEqual(new Set(['i/c1']));
		expect(keptClaimIds(storage, 'a/joe')).toEqual(new Set());
		storage.setItem('hush:kept:a/joe', 'not json');
		expect(keptClaimIds(storage, 'a/joe')).toEqual(new Set());
	});

	it('claimQuantity: the shape a claim row is created with', () => {
		expect(claimQuantity(2)).toEqual({ target_value: 1, value: 2, unit: '' });
		expect(claimQuantity(-1)).toEqual({ target_value: 1, value: 0, unit: '' });
	});
});
