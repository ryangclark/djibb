import { describe, it, expect } from 'vitest';
import { ListItemSchema } from '@djibb/protocol/list';
import {
	wishlistRows,
	newWishlistItem,
	itemChanges,
	editConflict,
	copiedItems
} from './items.js';

const L = 'l/' + 'L'.repeat(21);
const id = (/** @type {string} */ c) => 'i/' + c.repeat(21);
const G = 'g/' + 'G'.repeat(21);

/** @param {string} itemId @param {Record<string, unknown>} [over] */
function item(itemId, over = {}) {
	return {
		id: itemId,
		type: 'item',
		name: `name ${itemId.slice(2, 3)}`,
		description: '',
		parent_element_ref: L,
		references_entity_id: null,
		time_created: '2026-12-01T00:00:00.000Z',
		time_updated: '2026-12-01T00:00:00.000Z',
		time_deleted: null,
		value: { target_value: 1, max_value: 1, value: 0, unit: '' },
		version: 1,
		...over
	};
}

describe('wishlistRows', () => {
	it('lists live items in list order, reading their fields and want-count', () => {
		const data = {
			[L]: { id: L, type: 'list', child_element_refs: [id('b'), id('a')] },
			[id('a')]: item(id('a'), {
				description: 'Size M\n\nLink: x\nLink: y\nPrice: $30',
				value: { target_value: 2, max_value: 2, value: 0, unit: '' }
			}),
			[id('b')]: item(id('b'), {
				value: { target_value: 1, value: 1, unit: '' }
			})
		};
		const rows = wishlistRows(data, L);
		expect(rows.map((r) => r.id)).toEqual([id('b'), id('a')]);
		expect(rows[1]).toMatchObject({
			name: 'name a',
			fields: { notes: 'Size M', links: ['x', 'y'], price: '$30' },
			want: { count: 2 },
			received: false
		});
		expect(rows[0]).toMatchObject({ want: { count: null }, received: true });
	});

	it('skips archived and missing items, and walks into sections', () => {
		const data = {
			[L]: { id: L, type: 'list', child_element_refs: [id('a'), G, id('z')] },
			[G]: {
				id: G,
				type: 'group',
				child_element_refs: [id('c')],
				time_deleted: null
			},
			[id('a')]: item(id('a'), { time_deleted: '2026-12-02T00:00:00.000Z' }),
			[id('c')]: item(id('c'), { parent_element_ref: G })
		};
		expect(wishlistRows(data, L).map((r) => r.id)).toEqual([id('c')]);
	});

	it('is empty before the List has loaded', () => {
		expect(wishlistRows({}, L)).toEqual([]);
	});
});

describe('newWishlistItem', () => {
	it('builds a valid ListItem with the fields in its description', () => {
		const now = new Date('2026-12-06T00:00:00Z');
		const created = newWishlistItem({
			id: id('n'),
			listId: L,
			name: '  Scarf ',
			fields: { notes: 'Blue', links: ['a', 'b'], price: '$30' },
			want: { count: 2 },
			now
		});
		expect(created).toEqual({
			id: id('n'),
			type: 'item',
			name: 'Scarf',
			description: 'Blue\n\nLink: a\nLink: b\nPrice: $30',
			parent_element_ref: L,
			references_entity_id: null,
			time_created: '2026-12-06T00:00:00.000Z',
			time_updated: '2026-12-06T00:00:00.000Z',
			time_deleted: null,
			value: { target_value: 2, max_value: 2, value: 0, unit: '' },
			version: 0
		});
		expect(ListItemSchema.safeParse(created).success).toBe(true);
	});
});

describe('itemChanges', () => {
	/** @param {Record<string, unknown>} over */
	const rowWith = (over) =>
		wishlistRows(
			{
				[L]: { id: L, type: 'list', child_element_refs: [id('a')] },
				[id('a')]: item(id('a'), {
					name: 'Scarf',
					description: 'blue\r\n\r\nlink:  x \r\nColour: navy',
					...over
				})
			},
			L
		)[0];
	const row = rowWith({});
	/** @param {Partial<import('./items.js').Draft>} over */
	const draft = (over) => ({
		name: row.name,
		fields: row.fields,
		want: row.want,
		...over
	});

	it('changes nothing when nothing was edited, leaving a hand-edited description as it is', () => {
		expect(itemChanges(row, draft({}))).toBe(null);
	});

	it('rewrites the description only when its fields changed, guarded by what was opened', () => {
		expect(
			itemChanges(row, draft({ fields: { ...row.fields, price: '$5' } }))
		).toEqual({
			fields: { description: 'blue\n\nColour: navy\n\nLink: x\nPrice: $5' },
			expected: { description: row.description }
		});
	});

	it('puts a rename and a new want-count in one write, each guarded', () => {
		expect(
			itemChanges(row, draft({ name: 'Wool scarf', want: { count: null } }))
		).toEqual({
			fields: {
				name: 'Wool scarf',
				value: { target_value: 1, value: 0, unit: '' }
			},
			expected: { name: 'Scarf', value: row.quantity }
		});
	});

	it('trims both sides before comparing names', () => {
		const spaced = rowWith({ name: '  Scarf ' });
		expect(itemChanges(spaced, draft({ name: 'Scarf  ' }))).toBe(null);
		expect(itemChanges(spaced, draft({ name: '   ' }))).toBe(null);
	});
});

/** @template T @param {T | null} v @returns {T} */
function must(v) {
	if (v === null) throw new Error('expected changes');
	return v;
}

describe('editConflict', () => {
	const base = wishlistRows(
		{
			[L]: { id: L, type: 'list', child_element_refs: [id('a')] },
			[id('a')]: item(id('a'), { name: 'Scarf', description: 'blue' })
		},
		L
	)[0];

	it('is false when the fields being written are as they were when the sheet opened', () => {
		const changes = must(
			itemChanges(base, {
				name: 'Wool scarf',
				fields: base.fields,
				want: base.want
			})
		);
		// Someone else changed the description meanwhile: not ours to touch.
		const live = { ...base, description: 'red' };
		expect(editConflict(live, changes)).toBe(false);
	});

	it('is true when a field being written changed elsewhere since the sheet opened', () => {
		const changes = must(
			itemChanges(base, {
				name: 'Wool scarf',
				fields: base.fields,
				want: base.want
			})
		);
		expect(editConflict({ ...base, name: 'Silk scarf' }, changes)).toBe(true);
		expect(editConflict(null, changes)).toBe(true);
	});
});

describe('copiedItems', () => {
	it('copies each live item into the new list as is: name, notes and links, count and received mark, new ids, in order', () => {
		const NEW = 'l/' + 'N'.repeat(21);
		const data = {
			[L]: { id: L, type: 'list', child_element_refs: [id('b'), id('a')] },
			[id('a')]: item(id('a'), {
				description: 'Size M\n\nLink: x\nPrice: $30',
				value: { target_value: 2, max_value: 2, value: 0, unit: '' }
			}),
			[id('b')]: item(id('b'), {
				value: { target_value: 1, max_value: 1, value: 1, unit: '' }
			})
		};
		let n = 0;
		const copies = copiedItems(wishlistRows(data, L), {
			listId: NEW,
			makeId: () => id(String.fromCharCode(112 + n++)),
			now: new Date('2026-12-07T00:00:00.000Z')
		});
		expect(copies.map((c) => [c.id, c.name, c.parent_element_ref])).toEqual([
			[id('p'), 'name b', NEW],
			[id('q'), 'name a', NEW]
		]);
		expect(copies[1]).toMatchObject({
			description: 'Size M\n\nLink: x\nPrice: $30',
			value: { target_value: 2, max_value: 2, value: 0, unit: '' },
			references_entity_id: null,
			time_deleted: null
		});
		expect(copies[0].value.value).toBe(1);
		for (const c of copies) expect(ListItemSchema.safeParse(c).success).toBe(true);
	});
});
