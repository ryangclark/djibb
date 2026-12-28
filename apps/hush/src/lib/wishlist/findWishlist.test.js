import { describe, it, expect, vi } from 'vitest';
import {
	findWishlist,
	rememberWishlist,
	WISHLIST_NAME
} from './findWishlist.js';
import { MemoryStorage } from '../auth/memoryStorage.test-helper.js';

const MARKED = 'Kept by Hush.\n\nHush: wishlist';
const KEY = 'hush:wishlist:a/me';

/**
 * @param {Record<string, string | null>} lists id → description (null = 404/403)
 * @param {{ id: string, type: string, name: string | null }[]} [catalogRows]
 * @param {string[]} [localWork] ids with unflushed local work
 * @param {string[]} [filed] ids filed under a djibb.com Workspace
 */
function world(lists, catalogRows, localWork = [], filed = []) {
	const catalog = vi.fn(
		async () =>
			catalogRows ??
			Object.keys(lists).map((id) => ({ id, type: 'list', name: 'Something' }))
	);
	const readDescription = vi.fn(async (/** @type {string} */ id) => {
		const description = lists[id] ?? null;
		return description === null
			? null
			: { description, workspaceId: filed.includes(id) ? 'w/Personal' : null };
	});
	const hasLocalWork = vi.fn((/** @type {string} */ id) =>
		localWork.includes(id)
	);
	return {
		accountId: 'a/me',
		storage: new MemoryStorage(),
		catalog,
		readDescription,
		hasLocalWork
	};
}

describe('findWishlist', () => {
	it('finds the List carrying the Hush: wishlist marker in the owner catalog', async () => {
		const w = world({ 'l/a': 'groceries', 'l/b': MARKED });
		expect(await findWishlist(w)).toEqual({ id: 'l/b', adopt: false });
		// And remembers it for next time on this device.
		expect(w.storage.getItem(KEY)).toBe('l/b');
	});

	it('finds the marker on its own line anywhere in the description', async () => {
		const w = world({ 'l/a': 'My birthday list\nHush: wishlist\nthanks' });
		expect(await findWishlist(w)).toEqual({ id: 'l/a', adopt: false });
	});

	it('returns null when there is none, so the caller creates one', async () => {
		expect(await findWishlist(world({ 'l/a': 'groceries' }))).toBe(null);
	});

	it('looks at Lists named like a Wishlist first, and skips templates', async () => {
		const w = world({ 'l/a': 'x', 't/b': MARKED, 'l/c': MARKED }, [
			{ id: 'l/a', type: 'list', name: 'Groceries' },
			{ id: 't/b', type: 'template', name: WISHLIST_NAME },
			{ id: 'l/c', type: 'list', name: WISHLIST_NAME }
		]);
		expect(await findWishlist(w)).toEqual({ id: 'l/c', adopt: false });
		expect(w.readDescription.mock.calls[0][0]).toBe('l/c');
		expect(w.readDescription).not.toHaveBeenCalledWith('t/b');
	});

	it('adopts an unmarked List named "Wishlist" rather than making a second one', async () => {
		const w = world({ 'l/a': 'groceries', 'l/w': 'lost its marker' }, [
			{ id: 'l/a', type: 'list', name: 'Groceries' },
			{ id: 'l/w', type: 'list', name: WISHLIST_NAME }
		]);
		expect(await findWishlist(w)).toEqual({ id: 'l/w', adopt: true });
		expect(w.storage.getItem(KEY)).toBe('l/w');
	});

	it('prefers a marked List over an unmarked one named "Wishlist"', async () => {
		const w = world({ 'l/w': 'plain', 'l/m': MARKED }, [
			{ id: 'l/w', type: 'list', name: WISHLIST_NAME },
			{ id: 'l/m', type: 'list', name: 'Birthday' }
		]);
		expect(await findWishlist(w)).toEqual({ id: 'l/m', adopt: false });
	});

	it('uses the remembered id without searching', async () => {
		const w = world({ 'l/b': MARKED });
		rememberWishlist(w.storage, 'a/me', 'l/b');
		expect(await findWishlist(w)).toEqual({ id: 'l/b', adopt: false });
		expect(w.catalog).not.toHaveBeenCalled();
	});

	it('keeps a remembered id whose marker was edited away', async () => {
		const w = world({ 'l/b': 'marker deleted on djibb.com', 'l/x': MARKED });
		rememberWishlist(w.storage, 'a/me', 'l/b');
		expect(await findWishlist(w)).toEqual({ id: 'l/b', adopt: false });
		expect(w.storage.getItem(KEY)).toBe('l/b');
	});

	it('forgets a remembered id that is gone (404/403) and has no local work', async () => {
		const w = world({ 'l/new': MARKED });
		rememberWishlist(w.storage, 'a/me', 'l/gone');
		expect(await findWishlist(w)).toEqual({ id: 'l/new', adopt: false });
		expect(w.storage.getItem(KEY)).toBe('l/new');
	});

	it('keeps a remembered id djibb has not seen yet while its creation is still queued here', async () => {
		const w = world({}, [], ['l/queued']);
		rememberWishlist(w.storage, 'a/me', 'l/queued');
		expect(await findWishlist(w)).toEqual({
			id: 'l/queued',
			adopt: false,
			unsent: true
		});
		expect(w.hasLocalWork).toHaveBeenCalledWith('l/queued');
		expect(w.catalog).not.toHaveBeenCalled();
	});

	it('trusts the remembered id when djibb cannot be reached (offline)', async () => {
		const w = world({});
		rememberWishlist(w.storage, 'a/me', 'l/b');
		w.readDescription.mockRejectedValue(new TypeError('Failed to fetch'));
		expect(await findWishlist(w)).toEqual({ id: 'l/b', adopt: false, unchecked: true });
	});

	it('never calls it unsent when djibb could not be asked, queued work or not (GH #203)', async () => {
		const w = world({}, [], ['l/queued']);
		rememberWishlist(w.storage, 'a/me', 'l/queued');
		w.readDescription.mockRejectedValue(new TypeError('Failed to fetch'));
		expect(await findWishlist(w)).toEqual({
			id: 'l/queued',
			adopt: false,
			unchecked: true
		});
	});

	describe('Lists filed under a djibb.com Workspace (GH #204)', () => {
		it('never adopts a filed List named "Wishlist": makes a fresh one instead', async () => {
			const w = world({ 'l/w': 'my djibb.com list' }, [{ id: 'l/w', type: 'list', name: WISHLIST_NAME }], [], ['l/w']);
			expect(await findWishlist(w)).toBe(null);
			expect(w.storage.getItem(KEY)).toBe(null);
		});

		it('adopts an unfiled "Wishlist" over a filed one', async () => {
			const w = world(
				{ 'l/f': 'filed', 'l/u': 'unfiled' },
				[
					{ id: 'l/f', type: 'list', name: WISHLIST_NAME },
					{ id: 'l/u', type: 'list', name: WISHLIST_NAME }
				],
				[],
				['l/f']
			);
			expect(await findWishlist(w)).toEqual({ id: 'l/u', adopt: true });
		});

		it('keeps a marked Wishlist its owner filed, and says it is filed (no second Wishlist)', async () => {
			const w = world({ 'l/m': MARKED }, undefined, [], ['l/m']);
			expect(await findWishlist(w)).toEqual({ id: 'l/m', adopt: false, filed: true });
		});

		it('prefers an unfiled marked Wishlist over a filed one', async () => {
			const w = world({ 'l/f': MARKED, 'l/u': MARKED }, undefined, [], ['l/f']);
			expect(await findWishlist(w)).toEqual({ id: 'l/u', adopt: false });
		});

		it('keeps a remembered marked Wishlist that is filed, and says so', async () => {
			const w = world({ 'l/m': MARKED }, undefined, [], ['l/m']);
			rememberWishlist(w.storage, 'a/me', 'l/m');
			expect(await findWishlist(w)).toEqual({ id: 'l/m', adopt: false, filed: true });
			expect(w.catalog).not.toHaveBeenCalled();
		});

		it('forgets a remembered unmarked List that is filed (an earlier adoption) and searches again', async () => {
			const w = world(
				{ 'l/old': 'adopted djibb.com list', 'l/new': MARKED },
				undefined,
				[],
				['l/old']
			);
			rememberWishlist(w.storage, 'a/me', 'l/old');
			expect(await findWishlist(w)).toEqual({ id: 'l/new', adopt: false });
			expect(w.storage.getItem(KEY)).toBe('l/new');
		});
	});

	it('keeps remembered ids per account', async () => {
		const w = world({ 'l/mine': MARKED });
		rememberWishlist(w.storage, 'a/other', 'l/theirs');
		expect(await findWishlist(w)).toEqual({ id: 'l/mine', adopt: false });
	});
});
