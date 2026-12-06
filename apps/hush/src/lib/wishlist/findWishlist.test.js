import { describe, it, expect, vi } from 'vitest';
import {
	findWishlist,
	rememberWishlist,
	WISHLIST_NAME
} from './findWishlist.js';
import { MemoryStorage } from '../auth/memoryStorage.test-helper.js';

const createMemoryStorage = () => new MemoryStorage();

const MARKED = 'Kept by Hush.\n\nHush: wishlist';

/**
 * @param {Record<string, string | null>} lists id → description (null = can't read it)
 * @param {{ id: string, type: string, name: string | null }[]} [catalogRows]
 */
function world(lists, catalogRows) {
	const catalog = vi.fn(
		async () =>
			catalogRows ??
			Object.keys(lists).map((id) => ({ id, type: 'list', name: 'Something' }))
	);
	const readDescription = vi.fn(
		async (/** @type {string} */ id) => lists[id] ?? null
	);
	return { catalog, readDescription };
}

describe('findWishlist', () => {
	it('finds the List carrying the Hush: wishlist marker in the owner catalog', async () => {
		const w = world({ 'l/a': 'groceries', 'l/b': MARKED });
		const storage = createMemoryStorage();
		expect(await findWishlist({ accountId: 'a/me', storage, ...w })).toBe(
			'l/b'
		);
		// And remembers it for next time on this device.
		expect(storage.getItem('hush:wishlist:a/me')).toBe('l/b');
	});

	it('returns null when there is none, so the caller creates one', async () => {
		const w = world({ 'l/a': 'groceries' });
		expect(
			await findWishlist({
				accountId: 'a/me',
				storage: createMemoryStorage(),
				...w
			})
		).toBe(null);
	});

	it('looks at Lists named like a Wishlist first, and skips templates', async () => {
		const w = world({ 'l/a': 'x', 't/b': MARKED, 'l/c': MARKED }, [
			{ id: 'l/a', type: 'list', name: 'Groceries' },
			{ id: 't/b', type: 'template', name: WISHLIST_NAME },
			{ id: 'l/c', type: 'list', name: WISHLIST_NAME }
		]);
		expect(
			await findWishlist({
				accountId: 'a/me',
				storage: createMemoryStorage(),
				...w
			})
		).toBe('l/c');
		expect(w.readDescription.mock.calls[0][0]).toBe('l/c');
		expect(w.readDescription).not.toHaveBeenCalledWith('t/b');
	});

	it('uses the remembered id when it still carries the marker', async () => {
		const w = world({ 'l/b': MARKED });
		const storage = createMemoryStorage();
		rememberWishlist(storage, 'a/me', 'l/b');
		expect(await findWishlist({ accountId: 'a/me', storage, ...w })).toBe(
			'l/b'
		);
		expect(w.catalog).not.toHaveBeenCalled();
	});

	it('forgets a remembered id that is gone or no longer marked', async () => {
		const w = world({ 'l/old': 'unmarked now', 'l/new': MARKED });
		const storage = createMemoryStorage();
		rememberWishlist(storage, 'a/me', 'l/old');
		expect(await findWishlist({ accountId: 'a/me', storage, ...w })).toBe(
			'l/new'
		);
		expect(storage.getItem('hush:wishlist:a/me')).toBe('l/new');
	});

	it('trusts the remembered id when djibb cannot be reached (offline)', async () => {
		const storage = createMemoryStorage();
		rememberWishlist(storage, 'a/me', 'l/b');
		const readDescription = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		const catalog = vi.fn();
		expect(
			await findWishlist({
				accountId: 'a/me',
				storage,
				catalog,
				readDescription
			})
		).toBe('l/b');
	});

	it('keeps remembered ids per account', async () => {
		const storage = createMemoryStorage();
		rememberWishlist(storage, 'a/other', 'l/theirs');
		const w = world({ 'l/mine': MARKED });
		expect(await findWishlist({ accountId: 'a/me', storage, ...w })).toBe(
			'l/mine'
		);
	});
});
