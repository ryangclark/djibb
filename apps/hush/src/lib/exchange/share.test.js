// @ts-check
import { describe, expect, it } from 'vitest';
import { PushRefusedError } from '@djibb/client/oneshot';
import { shareMyList } from './share.js';

/**
 * @param {{ role?: string | null, grant?: () => Promise<void> }} [o]
 */
function fakes({ role = null, grant = async () => {} } = {}) {
	/** @type {string[]} */
	const calls = [];
	return {
		calls,
		deps: {
			serviceRole: async (/** @type {string} */ id) => {
				calls.push(`read ${id}`);
				return role;
			},
			makeServiceAdmin: async (
				/** @type {string} */ id,
				/** @type {string | null} */ expected
			) => {
				calls.push(`admin ${id} from ${expected}`);
				await grant();
			},
			link: async (/** @type {string} */ ex, /** @type {string} */ id) => {
				calls.push(`link ${ex} ${id}`);
				return { listId: id, visible: true };
			}
		}
	};
}

describe('shareMyList', () => {
	it('makes the service admin on the Wishlist first, then links it', async () => {
		const { deps, calls } = fakes();
		expect(await shareMyList(deps, 'l/EX', 'l/W')).toEqual({
			listId: 'l/W',
			visible: true
		});
		expect(calls).toEqual(['read l/W', 'admin l/W from null', 'link l/EX l/W']);
	});

	it('skips the grant when the service is already admin', async () => {
		const { deps, calls } = fakes({ role: 'admin' });
		await shareMyList(deps, 'l/EX', 'l/W');
		expect(calls).toEqual(['read l/W', 'link l/EX l/W']);
	});

	it('links anyway when djibb refuses the grant (an editor, not the owner)', async () => {
		const { deps, calls } = fakes({
			grant: async () => {
				throw new PushRefusedError([{ mutationId: 1, status: 'auth' }]);
			}
		});
		await shareMyList(deps, 'l/EX', 'l/W');
		expect(calls.at(-1)).toBe('link l/EX l/W');
	});

	it('stops on anything else, such as being offline', async () => {
		const { deps, calls } = fakes({
			grant: async () => {
				throw new TypeError('Failed to fetch');
			}
		});
		await expect(shareMyList(deps, 'l/EX', 'l/W')).rejects.toThrow(
			'Failed to fetch'
		);
		expect(calls).not.toContain('link l/EX l/W');
	});
});
