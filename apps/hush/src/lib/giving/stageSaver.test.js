// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { claimStages } from './givingList.js';
import { stageSaver } from './stageSaver.js';

const L = 'l/Giving';
const claim = {
	claimId: 'i/c1',
	name: 'Honey',
	forName: 'Dad',
	wishlistId: 'l/W',
	itemId: 'i/honey',
	exchangeId: null,
	price: ''
};

/** A Giving List as djibb keeps it: `rows` may hold archived ones the device never sees. */
function fake({ loaded = true, rows = /** @type {Record<string, any>} */ ({}) } = {}) {
	const root = { id: L, type: 'list', child_element_refs: [] };
	const server = { ...rows };
	/** @type {Record<string, any>} */
	const data = {};
	const sync = () => {
		for (const k of Object.keys(data)) delete data[k];
		data[L] = root;
		for (const [id, r] of Object.entries(server)) if (!r.time_deleted) data[id] = r;
	};
	if (loaded) sync();
	const list = {
		entityId: L,
		data,
		sendNow: vi.fn(),
		release: vi.fn(),
		mutate: {
			createListItem: async (/** @type {any} */ { item }) => {
				server[item.id] ??= item;
				sync();
			},
			unarchiveListItem: async (/** @type {any} */ { id }) => {
				server[id] = { ...server[id], time_deleted: null };
				sync();
			},
			setItemFields: async (/** @type {any} */ { id, fields }) => {
				server[id] = { ...server[id], ...fields };
				sync();
			}
		}
	};
	return { list, server, sync, stage: () => claimStages(data, L).get('i/c1') ?? null };
}

/** Time that moves only as it's slept through. */
function clock() {
	let t = 0;
	return {
		now: () => t,
		sleep: async (/** @type {number} */ ms) => {
			t += ms;
			await Promise.resolve();
		}
	};
}

describe('stageSaver (GH #226)', () => {
	it('saves in order, saying what each one replaced', async () => {
		const f = fake();
		const { save } = stageSaver({ hasUnsent: () => false, ...clock() });
		const open = async () => f.list;
		const got = await Promise.all([
			save(open, claim, 'bought'),
			save(open, claim, 'arrived'),
			save(open, claim, null)
		]);
		expect(got.map((g) => g.before)).toEqual([null, 'bought', 'arrived']);
		expect(f.stage()).toBe(null);
	});

	it('brings back a row archived on djibb.com, which this device can’t see', async () => {
		const f = fake({
			rows: {
				'i/c1': {
					id: 'i/c1',
					type: 'item',
					name: 'Honey',
					parent_element_ref: L,
					description: 'Claim: i/c1\nStage: bought',
					time_deleted: '2027-01-01'
				}
			}
		});
		const { save } = stageSaver({ hasUnsent: () => false, ...clock() });
		await save(async () => f.list, claim, 'arrived');
		expect(f.stage()).toBe('arrived');
	});

	it('waits for the List to load, and gives up without writing if it never does', async () => {
		const slow = fake({ loaded: false });
		const c = clock();
		const { save } = stageSaver({ hasUnsent: () => false, ...c });
		const saving = save(
			async () => slow.list,
			claim,
			'bought'
		);
		slow.sync();
		await saving;
		expect(slow.stage()).toBe('bought');

		const never = fake({ loaded: false });
		await expect(save(async () => never.list, claim, 'bought')).rejects.toThrow('didn’t load');
		expect(never.server).toEqual({});
		// And the next one still runs.
		await save(async () => slow.list, claim, 'arrived');
		expect(slow.stage()).toBe('arrived');
	});

	it('holds the List open until djibb has the change', async () => {
		const f = fake();
		let unsent = true;
		const { save } = stageSaver({ hasUnsent: () => unsent });
		await save(async () => f.list, claim, 'bought');
		expect(f.list.sendNow).toHaveBeenCalled();
		await new Promise((r) => setTimeout(r, 150));
		expect(f.list.release).not.toHaveBeenCalled();
		unsent = false;
		await vi.waitFor(() => expect(f.list.release).toHaveBeenCalledOnce());
	});
});
