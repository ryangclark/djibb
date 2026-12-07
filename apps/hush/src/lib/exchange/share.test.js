// @ts-check
import { describe, expect, it } from 'vitest';
import { PushRefusedError } from '@djibb/client/oneshot';
import { shareMyList } from './share.js';

/**
 * A fake djibb + service: `role` is the service's role on the list; the
 * link answers `waitingFor: 'service'` until it is admin.
 *
 * @param {{ role?: string | null, grant?: (n: number) => Promise<void>, linked?: any }} [o]
 */
function fakes({ role = null, grant, linked } = {}) {
	/** @type {string[]} */
	const calls = [];
	let current = role;
	let grants = 0;
	return {
		calls,
		deps: {
			link: async (/** @type {string} */ ex, /** @type {string} */ id) => {
				calls.push(`link ${id}`);
				if (linked) return linked;
				return current === 'admin'
					? { listId: id, visible: true, waitingFor: null }
					: { listId: id, visible: false, waitingFor: 'service' };
			},
			serviceRole: async (/** @type {string} */ id) => {
				calls.push(`read ${id}`);
				return current;
			},
			makeServiceAdmin: async (
				/** @type {string} */ id,
				/** @type {string | null} */ expected
			) => {
				calls.push(`admin ${id} from ${expected}`);
				grants += 1;
				if (grant) await grant(grants);
				else current = 'admin';
			}
		},
		setRole: (/** @type {string | null} */ r) => (current = r)
	};
}

/** @param {string} status @param {string} [reason] */
const refusal = (status, reason) =>
	new PushRefusedError([{ mutationId: 1, status: /** @type {any} */ (status), reason }]);

describe('shareMyList', () => {
	it('links first, and makes the service admin only when the link asks for it', async () => {
		const { deps, calls } = fakes();
		expect(await shareMyList(deps, 'l/EX', 'l/W')).toEqual({
			listId: 'l/W',
			visible: true,
			waitingFor: null
		});
		expect(calls).toEqual([
			'link l/W',
			'read l/W',
			'admin l/W from null',
			'read l/W',
			'link l/W'
		]);
	});

	it('grants nothing when the link is refused or already shared', async () => {
		const refused = fakes();
		refused.deps.link = async () => {
			throw new Error('cant-edit');
		};
		await expect(shareMyList(refused.deps, 'l/EX', 'l/W')).rejects.toThrow();
		expect(refused.calls).toEqual([]);

		const shared = fakes({ role: 'admin' });
		await shareMyList(shared.deps, 'l/EX', 'l/W');
		expect(shared.calls).toEqual(['link l/W']);
	});

	it('says "only the owner" only when djibb refuses the grant for this person’s role', async () => {
		for (const err of [refusal('auth'), refusal('auth', 'owner_protected')]) {
			const { deps, calls } = fakes({
				grant: async () => {
					throw err;
				}
			});
			expect(await shareMyList(deps, 'l/EX', 'l/W')).toMatchObject({
				visible: false,
				waitingFor: 'owner'
			});
			expect(calls.filter((c) => c.startsWith('link'))).toHaveLength(1);
		}
	});

	it('on stale, re-reads the role and re-sends once', async () => {
		const f = fakes({
			grant: async (n) => {
				if (n === 1) {
					f.setRole('viewer');
					throw refusal('stale');
				}
				f.setRole('admin');
			}
		});
		await shareMyList(f.deps, 'l/EX', 'l/W');
		expect(f.calls).toContain('admin l/W from null');
		expect(f.calls).toContain('admin l/W from viewer');
		expect(f.calls.at(-1)).toBe('link l/W');
	});

	it('re-sends once when an acked grant doesn’t read back, then gives up as an error', async () => {
		const f = fakes({ grant: async () => {} });
		await expect(shareMyList(f.deps, 'l/EX', 'l/W')).rejects.toThrow(
			'could not be made an admin'
		);
		expect(f.calls.filter((c) => c.startsWith('admin'))).toHaveLength(2);
	});

	it('treats anything else as an error, not as "only the owner"', async () => {
		for (const err of [refusal('precondition'), new TypeError('Failed to fetch')]) {
			const { deps } = fakes({
				grant: async () => {
					throw err;
				}
			});
			await expect(shareMyList(deps, 'l/EX', 'l/W')).rejects.toBe(err);
		}
	});
});
