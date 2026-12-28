// @ts-check
import { describe, expect, it } from 'vitest';

import { client as createListItem } from '@djibb/protocol/list/mutators/createListItem';

/**
 * A minimal in-memory stand-in for a Replicache `WriteTransaction`: just
 * the `get` / `has` / `set` / `scan` surface `createListItem.client` uses.
 * As in Replicache, a write is only readable once its promise settles.
 *
 * @param {Record<string, any>} initial
 */
function fakeTx(initial) {
	const store = new Map(Object.entries(structuredClone(initial)));
	const tx = {
		/** @param {string} key */
		get: async (key) => store.get(key),
		/** @param {string} key */
		has: async (key) => store.has(key),
		/** @param {string} key @param {any} value */
		set: async (key, value) => {
			const copy = structuredClone(value);
			await new Promise((resolve) => setTimeout(resolve));
			store.set(key, copy);
		},
		/** @param {{ prefix: string }} opts */
		scan: ({ prefix }) => ({
			async *[Symbol.asyncIterator]() {
				for (const [k, v] of [...store.entries()].sort()) {
					if (k.startsWith(prefix)) yield v;
				}
			}
		})
	};
	return { tx: /** @type {any} */ (tx), store };
}

const LIST = `l/${'a'.repeat(21)}`;
const GROUP = `g/${'g'.repeat(21)}`;
const ITEM = `i/${'i'.repeat(21)}`;
const T0 = new Date(0).toISOString();

const list = {
	id: LIST,
	type: 'list',
	name: 'L',
	description: '',
	child_element_refs: [ITEM],
	authorization_rules: { authorized_accounts: {}, default_role: 'ownerless', set_by: 'defaults' },
	workspace_id: null,
	forked_from_id: null,
	meta: null,
	slot: null,
	time_created: T0,
	time_deleted: null,
	time_updated: T0,
	version: 3
};
const group = {
	id: GROUP,
	type: 'group',
	name: 'G',
	description: '',
	child_element_refs: [],
	parent_element_ref: LIST,
	time_created: T0,
	time_deleted: null,
	time_updated: T0,
	version: 1
};
/** @type {import('@djibb/protocol/list').ListItem} */
const item = {
	id: ITEM,
	type: 'item',
	name: 'original',
	description: '',
	parent_element_ref: LIST,
	references_entity_id: null,
	time_created: new Date(0),
	time_deleted: null,
	time_updated: new Date(0),
	value: { target_value: 1, value: 0, unit: 'bool' },
	version: 2
};

describe('createListItem client mutator on an existing id (matches the server)', () => {
	it('touches neither the item nor any parent, even when it names a different parent', async () => {
		const { tx, store } = fakeTx({
			[LIST]: list,
			[GROUP]: group,
			[ITEM]: { ...item, time_created: T0, time_updated: T0 }
		});
		const before = structuredClone(Object.fromEntries(store));

		await createListItem(
			tx,
			{ item: { ...item, name: 'hijack', parent_element_ref: GROUP } },
			{ accountId: null, timestamp_client: null }
		);

		expect(Object.fromEntries(store)).toEqual(before);
	});

	it('still creates a new item under its parent', async () => {
		const NEW = `i/${'n'.repeat(21)}`;
		const { tx, store } = fakeTx({ [LIST]: list, [GROUP]: group });

		await createListItem(
			tx,
			{ item: { ...item, id: NEW, parent_element_ref: GROUP } },
			{ accountId: null, timestamp_client: null }
		);

		expect(store.get(GROUP).child_element_refs).toEqual([NEW]);
		expect(store.get(NEW)?.name).toBe('original');
		expect(store.get(LIST).version).toBe(4);
	});

	it('keeps a new item on the list itself while bumping the same list’s version', async () => {
		const NEW = `i/${'n'.repeat(21)}`;
		const { tx, store } = fakeTx({ [LIST]: list });

		await createListItem(
			tx,
			{ item: { ...item, id: NEW, parent_element_ref: LIST } },
			{ accountId: null, timestamp_client: null }
		);

		expect(store.get(LIST)).toMatchObject({ child_element_refs: [ITEM, NEW], version: 4 });
		expect(store.get(NEW)?.name).toBe('original');
	});
});
