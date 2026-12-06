// @ts-check

/**
 * Text limits on the client (`TEXT_LIMITS`): an over-limit name or
 * description must be refused *before* it is enqueued, with a clear error.
 * Otherwise Replicache applies it locally, the server skip-and-acks it, and
 * the next pull silently rolls it back — the user sees their text vanish
 * with no reason.
 *
 * The check lives in the shared client-mutator wrapper (`mutators`), which
 * is the one path every Replicache client (djibb.com, Hush) writes through.
 * A Replicache mutator that throws commits nothing and enqueues nothing.
 */

import { describe, expect, it } from 'vitest';
import { mutators } from '@djibb/protocol/list/mutators/client';
import { TEXT_LIMITS } from '@djibb/protocol/list';
import { TextTooLongError } from '@djibb/protocol/errors';

const LIST = `l/${'a'.repeat(21)}`;
const ITEM = `i/${'b'.repeat(21)}`;
const GROUP = `g/${'c'.repeat(21)}`;
const over = (/** @type {number} */ n) => 'x'.repeat(n + 1);

/** A write transaction over a plain map; records every `set`. */
function fakeTx(/** @type {Record<string, unknown>} */ initial = {}) {
	const store = new Map(Object.entries(initial));
	/** @type {string[]} */
	const sets = [];
	const tx = {
		get: async (/** @type {string} */ k) => store.get(k),
		has: async (/** @type {string} */ k) => store.has(k),
		isEmpty: async () => store.size === 0,
		set: async (/** @type {string} */ k, /** @type {unknown} */ v) => {
			sets.push(k);
			store.set(k, v);
		},
		put: async (/** @type {string} */ k, /** @type {unknown} */ v) => {
			sets.push(k);
			store.set(k, v);
		},
		del: async () => true,
		/** Values under `prefix`, in key order; enough for the mutators here. */
		scan: (/** @type {{ prefix?: string, limit?: number }} */ opts = {}) => {
			const values = [...store.keys()]
				.sort()
				.filter((k) => k.startsWith(opts.prefix ?? ''))
				.slice(0, opts.limit ?? Infinity)
				.map((k) => store.get(k));
			return {
				async *[Symbol.asyncIterator]() {
					yield* values;
				},
				toArray: async () => values
			};
		}
	};
	return { tx: /** @type {any} */ (tx), sets, store };
}

const env = () => ({ accountId: null, timestamp_client: new Date().toISOString() });

function listRow() {
	const now = new Date().toISOString();
	return {
		authorization_rules: { authorized_accounts: {}, default_role: 'ownerless', set_by: 'defaults' },
		child_element_refs: [],
		description: '',
		forked_from_id: null,
		meta: null,
		type: 'list',
		id: LIST,
		name: 'List',
		slot: null,
		cascade_source: null,
		time_created: now,
		time_deleted: null,
		time_updated: now,
		version: 1,
		workspace_id: null
	};
}

function itemRow(/** @type {Partial<Record<string, unknown>>} */ over = {}) {
	const now = new Date().toISOString();
	return {
		id: ITEM,
		name: 'Item',
		description: '',
		parent_element_ref: LIST,
		references_entity_id: null,
		time_created: now,
		time_deleted: null,
		time_updated: now,
		type: 'item',
		value: { target_value: 1, value: 0, unit: 'bool' },
		version: 0,
		...over
	};
}

function groupRow() {
	const now = new Date().toISOString();
	return {
		id: GROUP,
		child_element_refs: [],
		name: 'Group',
		description: '',
		parent_element_ref: LIST,
		time_created: now,
		time_deleted: null,
		time_updated: now,
		type: 'group',
		version: 0
	};
}

/**
 * @param {string} name
 * @param {Record<string, unknown>} args
 * @param {Record<string, unknown>} [initial]
 */
async function run(name, args, initial) {
	const { tx, sets } = fakeTx(initial);
	const fn = /** @type {any} */ (mutators)[name];
	const result = await fn(tx, { ...env(), ...args }).then(
		() => null,
		(/** @type {unknown} */ err) => err
	);
	return { error: result, sets };
}

describe('client text limits', () => {
	it('createListItem refuses an over-limit item name before writing', async () => {
		const { error, sets } = await run(
			'createListItem',
			{ item: itemRow({ name: over(TEXT_LIMITS.item.name) }) },
			{ [LIST]: listRow() }
		);
		expect(error).toBeInstanceOf(TextTooLongError);
		expect(/** @type {Error} */ (error).message).toMatch(/item\.name.*1,?001.*1,?000/);
		expect(sets).toEqual([]);
	});

	it('createListItem accepts an item exactly at the limit', async () => {
		const { error, sets } = await run(
			'createListItem',
			{
				item: itemRow({
					name: 'n'.repeat(TEXT_LIMITS.item.name),
					description: 'd'.repeat(TEXT_LIMITS.item.description)
				})
			},
			{ [LIST]: listRow() }
		);
		expect(error).toBeNull();
		expect(sets).toContain(ITEM);
	});

	it('setItemFields refuses an over-limit description', async () => {
		const { error, sets } = await run(
			'setItemFields',
			{ id: ITEM, fields: { description: over(TEXT_LIMITS.item.description) } },
			{ [LIST]: listRow(), [ITEM]: itemRow() }
		);
		expect(error).toBeInstanceOf(TextTooLongError);
		expect(sets).toEqual([]);
	});

	it('refuses an undo that would restore over-limit text, but not a trim of it', async () => {
		const long = over(TEXT_LIMITS.item.description);
		const initial = { [LIST]: listRow(), [ITEM]: itemRow({ description: long }) };

		// Forward: trim. The long value appears only in `expected`.
		const trim = await run(
			'setItemFields',
			{ id: ITEM, fields: { description: 'trimmed' }, expected: { description: long } },
			initial
		);
		expect(trim.error).toBeNull();

		// Inverse: write the long value back. Refused with a clear error.
		const undo = await run(
			'setItemFields',
			{ id: ITEM, fields: { description: long }, expected: { description: 'trimmed' } },
			{ [LIST]: listRow(), [ITEM]: itemRow({ description: 'trimmed' }) }
		);
		expect(undo.error).toBeInstanceOf(TextTooLongError);
		expect(undo.sets).toEqual([]);
	});

	it('setItemsAtomic refuses an over-limit name', async () => {
		const { error, sets } = await run(
			'setItemsAtomic',
			{ items: [{ id: ITEM, fields: { name: over(TEXT_LIMITS.item.name) } }] },
			{ [LIST]: listRow(), [ITEM]: itemRow() }
		);
		expect(error).toBeInstanceOf(TextTooLongError);
		expect(sets).toEqual([]);
	});

	it('initList refuses over-limit content', async () => {
		const item = itemRow({ description: over(TEXT_LIMITS.item.description) });
		const { error, sets } = await run('initList', {
			listId: LIST,
			workspaceId: null,
			childElementRefs: [item.id],
			groups: [],
			items: [item]
		});
		expect(error).toBeInstanceOf(TextTooLongError);
		expect(sets).toEqual([]);
	});

	it('setGroupFields refuses an over-limit group name', async () => {
		const { error, sets } = await run(
			'setGroupFields',
			{ id: GROUP, fields: { name: over(TEXT_LIMITS.group.name) } },
			{ [LIST]: listRow(), [GROUP]: groupRow() }
		);
		expect(error).toBeInstanceOf(TextTooLongError);
		expect(sets).toEqual([]);
	});

	it('renameList and setDescription refuse over-limit list text', async () => {
		const rename = await run(
			'renameList',
			{ listId: LIST, name: over(TEXT_LIMITS.list.name) },
			{ [LIST]: listRow() }
		);
		expect(rename.error).toBeInstanceOf(TextTooLongError);
		const describe_ = await run(
			'setDescription',
			{ listId: LIST, description: over(TEXT_LIMITS.list.description) },
			{ [LIST]: listRow() }
		);
		expect(describe_.error).toBeInstanceOf(TextTooLongError);
	});

	it('mintFromBlank is not text-capped (it copies a stored Blank exactly)', async () => {
		const item = itemRow({ description: over(TEXT_LIMITS.item.description) });
		const { error } = await run('mintFromBlank', {
			listId: LIST,
			workspaceId: null,
			blankId: `t/${'d'.repeat(21)}`,
			name: 'Packing',
			childElementRefs: [item.id],
			groups: [],
			items: [item]
		});
		expect(error).not.toBeInstanceOf(TextTooLongError);
	});
});
