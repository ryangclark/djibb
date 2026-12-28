import { describe, it, expect, vi } from 'vitest';
import { saveWishlist, SAVE_TIMEOUT_MS, WishlistNotSavedError } from './saveWishlist.js';

/** @param {Partial<Parameters<typeof saveWishlist>[0]>} over */
function setup(over) {
	let clock = 0;
	return {
		found: { id: 'l/w', adopt: false },
		isEmpty: vi.fn(async () => false),
		create: vi.fn(async () => {}),
		sendNow: vi.fn(),
		isSaved: vi.fn(async () => true),
		sleep: vi.fn(async (/** @type {number} */ ms) => void (clock += ms)),
		now: () => clock,
		...over
	};
}
const unsent = /** @type {const} */ ({ id: 'l/w', adopt: false, unsent: true });

describe('saveWishlist', () => {
	it('asks nothing when djibb already has it', async () => {
		const io = setup({});
		await saveWishlist(io);
		expect(io.isSaved).not.toHaveBeenCalled();
		expect(io.create).not.toHaveBeenCalled();
	});

	it('waits for a queued list to arrive, through failed reads', async () => {
		const isSaved = vi
			.fn()
			.mockResolvedValueOnce(false)
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValue(true);
		const io = setup({ found: unsent, isSaved });
		await saveWishlist(io);
		expect(io.sendNow).toHaveBeenCalledTimes(1);
		expect(isSaved).toHaveBeenCalledTimes(3);
		expect(io.create).not.toHaveBeenCalled();
	});

	it('creates it again when its creation was lost', async () => {
		const io = setup({ found: unsent, isEmpty: async () => true });
		await saveWishlist(io);
		expect(io.create).toHaveBeenCalledTimes(1);
	});

	it('gives up after a while', async () => {
		const io = setup({ found: unsent, isSaved: async () => false });
		await expect(saveWishlist(io)).rejects.toBeInstanceOf(WishlistNotSavedError);
		expect(io.now()).toBe(SAVE_TIMEOUT_MS);
	});

	it('never creates one when djibb could not be asked', async () => {
		const io = setup({
			found: { id: 'l/w', adopt: false, unchecked: true },
			isEmpty: async () => true
		});
		await expect(saveWishlist(io)).rejects.toBeInstanceOf(WishlistNotSavedError);
		expect(io.create).not.toHaveBeenCalled();
	});
});
