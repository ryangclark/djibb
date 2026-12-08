// @ts-check
import { describe, expect, it, vi } from 'vitest';
import {
	findGivingList,
	givingRows,
	GIVING_NAME,
	maybeFor,
	newGivingItem,
	rememberGivingList
} from './givingList.js';
import { formatGivingRow, emptyGivingRow } from '$lib/records/givingRow.js';
import { MemoryStorage } from '../auth/memoryStorage.test-helper.js';

const MARKED = 'Kept by Hush.\n\nHush: giving';
const KEY = 'hush:giving:a/me';

/**
 * @param {Record<string, string | null>} lists id → description (null = 404/403)
 * @param {{ names?: Record<string, string>, localWork?: string[], filed?: string[] }} [o]
 */
function world(lists, { names = {}, localWork = [], filed = [] } = {}) {
	return {
		accountId: 'a/me',
		storage: new MemoryStorage(),
		catalog: vi.fn(async () =>
			Object.keys(lists).map((id) => ({ id, type: 'list', name: names[id] ?? 'Something' }))
		),
		readDescription: vi.fn(async (/** @type {string} */ id) => {
			const description = lists[id] ?? null;
			return description === null
				? null
				: { description, workspaceId: filed.includes(id) ? 'w/Team' : null };
		}),
		hasLocalWork: vi.fn((/** @type {string} */ id) => localWork.includes(id))
	};
}

describe('findGivingList', () => {
	it('finds the List marked `Hush: giving` in the owner’s catalog, and remembers it', async () => {
		const w = world({ 'l/wish': 'Hush: wishlist', 'l/give': MARKED });
		expect(await findGivingList(w)).toBe('l/give');
		expect(w.storage.getItem(KEY)).toBe('l/give');
	});

	it('is null when there is none (the caller makes one)', async () => {
		expect(await findGivingList(world({ 'l/wish': 'Hush: wishlist' }))).toBe(null);
	});

	it('never adopts an unmarked List by name', async () => {
		const w = world({ 'l/x': 'Just mine' }, { names: { 'l/x': GIVING_NAME } });
		expect(await findGivingList(w)).toBe(null);
	});

	it('never uses one filed under a Workspace: its members could read the Maybes', async () => {
		const w = world({ 'l/filed': MARKED, 'l/ok': MARKED }, { filed: ['l/filed'] });
		expect(await findGivingList(w)).toBe('l/ok');
		expect(await findGivingList(world({ 'l/filed': MARKED }, { filed: ['l/filed'] }))).toBe(null);
	});

	it('trusts the remembered List without searching', async () => {
		const w = world({ 'l/give': MARKED });
		rememberGivingList(w.storage, 'a/me', 'l/give');
		expect(await findGivingList(w)).toBe('l/give');
		expect(w.catalog).not.toHaveBeenCalled();
	});

	it('keeps the remembered List offline, and while its creation is still queued', async () => {
		const offline = world({});
		offline.readDescription.mockRejectedValue(new Error('offline'));
		rememberGivingList(offline.storage, 'a/me', 'l/give');
		expect(await findGivingList(offline)).toBe('l/give');

		const queued = world({ 'l/give': null }, { localWork: ['l/give'] });
		rememberGivingList(queued.storage, 'a/me', 'l/give');
		expect(await findGivingList(queued)).toBe('l/give');
	});

	it('forgets a remembered List that is gone, filed or unmarked, and searches again', async () => {
		for (const [lists, filed] of /** @type {const} */ ([
			[{ 'l/old': null, 'l/new': MARKED }, []],
			[{ 'l/old': MARKED, 'l/new': MARKED }, ['l/old']],
			[{ 'l/old': 'Something else', 'l/new': MARKED }, []]
		])) {
			const w = world(lists, { filed: [...filed] });
			rememberGivingList(w.storage, 'a/me', 'l/old');
			expect(await findGivingList(w)).toBe('l/new');
			expect(w.storage.getItem(KEY)).toBe('l/new');
		}
	});
});

const W = 'l/WishlistAAAAAAAAAAAAA';
const EX = 'l/ExchangeAAAAAAAAAAAAA';

/**
 * @param {string} id
 * @param {string} itemId
 * @param {{ deleted?: boolean, at?: string, name?: string }} [o]
 */
function el(id, itemId, { deleted = false, at = '2027-01-01T00:00:00Z', name = 'Scarf' } = {}) {
	return {
		id,
		type: 'item',
		name,
		parent_element_ref: 'l/give',
		time_created: at,
		time_deleted: deleted ? at : null,
		description: formatGivingRow({
			...emptyGivingRow(),
			forName: 'Aunt May',
			wishlistId: W,
			itemId,
			exchangeId: EX,
			price: '$20'
		}),
		value: { target_value: 1, value: 0, unit: '' }
	};
}

describe('givingRows', () => {
	it('reads each live row once per item, oldest first; archived ones are gone', () => {
		const data = {
			'l/give': { child_element_refs: ['i/b', 'i/a', 'i/c', 'i/dup'] },
			'i/a': el('i/a', 'i/scarf', { at: '2027-01-01T00:00:00Z' }),
			'i/b': el('i/b', 'i/mug', { at: '2027-01-02T00:00:00Z', name: 'Mug' }),
			'i/c': el('i/c', 'i/lamp', { deleted: true }),
			'i/dup': el('i/dup', 'i/scarf', { at: '2027-01-03T00:00:00Z' })
		};
		const rows = givingRows(data, 'l/give');
		expect(rows.map((r) => r.id)).toEqual(['i/a', 'i/b']);
		expect(rows[0]).toMatchObject({
			name: 'Scarf',
			record: { forName: 'Aunt May', wishlistId: W, itemId: 'i/scarf', price: '$20' }
		});
	});

	it('skips rows that name no item', () => {
		const data = {
			'l/give': { child_element_refs: ['i/x'] },
			'i/x': { ...el('i/x', 'i/scarf'), description: 'Just a note I typed on djibb.com' }
		};
		expect(givingRows(data, 'l/give')).toEqual([]);
	});

	it('maybeFor finds the row for an item', () => {
		const data = { 'l/give': { child_element_refs: ['i/a'] }, 'i/a': el('i/a', 'i/scarf') };
		const rows = givingRows(data, 'l/give');
		expect(maybeFor(rows, W, 'i/scarf')?.id).toBe('i/a');
		expect(maybeFor(rows, W, 'i/mug')).toBe(null);
		expect(maybeFor(rows, 'l/other', 'i/scarf')).toBe(null);
	});
});

describe('newGivingItem', () => {
	it('is a plain item on the giver’s own List, named for the item', () => {
		const item = newGivingItem({
			id: 'i/new',
			listId: 'l/give',
			name: ' Scarf ',
			record: { ...emptyGivingRow(), wishlistId: W, itemId: 'i/scarf' },
			now: new Date('2027-01-01T00:00:00Z')
		});
		expect(item).toMatchObject({
			id: 'i/new',
			type: 'item',
			name: 'Scarf',
			parent_element_ref: 'l/give',
			references_entity_id: null,
			description: `Wishlist: ${W}\nItem id: i/scarf`,
			time_created: '2027-01-01T00:00:00.000Z'
		});
	});
});
