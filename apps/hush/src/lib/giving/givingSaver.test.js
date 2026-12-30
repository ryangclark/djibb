// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { claimStages, newOffListGift, newPersonRow, offListGifts, trackerPeople } from './givingList.js';
import { claimStageWrite, giftStageWrite, givingSaver, newRowWrite, orderWrite, removeWrite, restoreWrite } from './givingSaver.js';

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
	const root = { id: L, type: 'list', child_element_refs: /** @type {string[]} */ (Object.keys(rows)) };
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
				if (!server[item.id]) root.child_element_refs.push(item.id);
				server[item.id] ??= item;
				sync();
			},
			archiveListItem: async (/** @type {any} */ { id }) => {
				server[id] = { ...server[id], time_deleted: '2027-01-01' };
				sync();
			},
			reorderListItem: async (/** @type {any} */ { id, toIndex }) => {
				const refs = root.child_element_refs;
				refs.splice(refs.indexOf(id), 1);
				refs.splice(toIndex, 0, id);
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

describe('givingSaver (GH #226)', () => {
	it('saves in order, saying what each one replaced', async () => {
		const f = fake();
		const { save } = givingSaver({ hasUnsent: () => false, ...clock() });
		const open = async () => f.list;
		const got = await Promise.all([
			save(open, claimStageWrite(claim, 'bought')),
			save(open, claimStageWrite(claim, 'arrived')),
			save(open, claimStageWrite(claim, null))
		]);
		expect(got.map((g) => g.value)).toEqual([null, 'bought', 'arrived']);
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
		const { save } = givingSaver({ hasUnsent: () => false, ...clock() });
		await save(async () => f.list, claimStageWrite(claim, 'arrived'));
		expect(f.stage()).toBe('arrived');
	});

	it('waits for the List to load, and gives up without writing if it never does', async () => {
		const slow = fake({ loaded: false });
		const c = clock();
		const { save } = givingSaver({ hasUnsent: () => false, ...c });
		const saving = save(
			async () => slow.list,
			claimStageWrite(claim, 'bought')
		);
		slow.sync();
		await saving;
		expect(slow.stage()).toBe('bought');

		const never = fake({ loaded: false });
		await expect(save(async () => never.list, claimStageWrite(claim, 'bought'))).rejects.toThrow('didn’t load');
		expect(never.server).toEqual({});
		// And the next one still runs.
		await save(async () => slow.list, claimStageWrite(claim, 'arrived'));
		expect(slow.stage()).toBe('arrived');
	});

	it('holds the List open until djibb has the change', async () => {
		const f = fake();
		let unsent = true;
		const { save } = givingSaver({ hasUnsent: () => unsent });
		await save(async () => f.list, claimStageWrite(claim, 'bought'));
		expect(f.list.sendNow).toHaveBeenCalled();
		await new Promise((r) => setTimeout(r, 150));
		expect(f.list.release).not.toHaveBeenCalled();
		unsent = false;
		await vi.waitFor(() => expect(f.list.release).toHaveBeenCalledOnce());
	});
});

describe('the grid’s writes (GH #226)', () => {
	const setup = () => {
		const f = fake();
		const { save } = givingSaver({ hasUnsent: () => false, ...clock() });
		return { f, run: (/** @type {any} */ write) => save(async () => f.list, write) };
	};
	const hat = (/** @type {import('./stages.js').Stage | null} */ stage) =>
		newRowWrite((listId, now) =>
			newOffListGift({ id: 'i/hat', listId, name: 'Hat', personId: 'l/W', forName: 'Dad', exchangeId: null, stage, now })
		);

	it('add an off-list gift, make it a plan, and take it away and back', async () => {
		const { f, run } = setup();
		const gifts = () => offListGifts(f.list.data, L).map((g) => [g.name, g.record.personId, g.record.stage]);
		await run(hat(null));
		expect(gifts()).toEqual([['Hat', 'l/W', null]]);
		await run(giftStageWrite('i/hat', 'planned'));
		expect(gifts()).toEqual([['Hat', 'l/W', 'planned']]);
		await run(giftStageWrite('i/hat', null));
		expect(gifts()).toEqual([['Hat', 'l/W', null]]);
		await run(removeWrite(['i/hat']));
		expect(gifts()).toEqual([]);
		await expect(run(giftStageWrite('i/hat', 'bought'))).rejects.toThrow('any more');
		await expect(run(removeWrite(['i/other']))).rejects.toThrow('Not in this');
		await expect(run(restoreWrite(['i/hat'], 'l/Another'))).rejects.toThrow('another');
		await run(restoreWrite(['i/hat'], L));
		expect(gifts()).toEqual([['Hat', 'l/W', null]]);
	});

	it('put people in order, making rows only for those without one', async () => {
		const { f, run } = setup();
		const order = () => trackerPeople(f.list.data, L).map((p) => p.name);
		await run(hat('planned'));
		const dad = { key: 'l/Dad', rowId: null, wishlistId: 'l/Dad', name: 'Dad' };
		const mom = { key: 'l/Mom', rowId: null, wishlistId: 'l/Mom', name: 'Mom' };
		await run(orderWrite([mom, dad]));
		expect(order()).toEqual(['Mom', 'Dad']);
		const rows = Object.keys(f.server).length;
		// A second device that hasn't seen the rows makes the same ones.
		await run(orderWrite([dad, mom]));
		expect(order()).toEqual(['Dad', 'Mom']);
		expect(Object.keys(f.server)).toHaveLength(rows);
		// Someone who isn't on screen keeps their place.
		await run(orderWrite([mom]));
		expect(order()).toEqual(['Dad', 'Mom']);
		await run(orderWrite([{ key: 'l/Jo', rowId: null, wishlistId: 'l/Jo', name: 'Jo' }, { ...dad, rowId: 'i/Dad' }]));
		expect(order()).toEqual(['Jo', 'Mom', 'Dad']);
	});

	it('ordering someone whose row was archived elsewhere brings them back', async () => {
		const { f, run } = setup();
		await run(newRowWrite((listId, now) => newPersonRow({ id: 'i/Robin', listId, name: 'Robin', wishlistId: null, now })));
		await run(removeWrite(['i/Robin']));
		await run(orderWrite([{ key: 'i/Robin', rowId: null, wishlistId: null, name: 'Robin' }]));
		expect(trackerPeople(f.list.data, L).map((p) => p.id)).toEqual(['i/Robin']);
	});
});
