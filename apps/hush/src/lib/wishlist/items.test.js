import { describe, it, expect } from 'vitest';
import { ListItemSchema } from '@djibb/protocol/list';
import { wishlistRows, newWishlistItem, itemChanges } from './items.js';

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
	const row = wishlistRows(
		{
			[L]: { id: L, type: 'list', child_element_refs: [id('a')] },
			[id('a')]: item(id('a'), {
				name: 'Scarf',
				description: 'blue\r\n\r\nlink:  x \r\nColour: navy'
			})
		},
		L
	)[0];

	it('changes nothing when nothing was edited, leaving a hand-edited description as it is', () => {
		expect(
			itemChanges(row, { name: 'Scarf', fields: row.fields, want: row.want })
		).toEqual({ fields: null, quantity: null });
	});

	it('rewrites the description only when its fields changed', () => {
		const changes = itemChanges(row, {
			name: 'Scarf',
			fields: { ...row.fields, price: '$5' },
			want: row.want
		});
		expect(changes).toEqual({
			fields: { description: 'blue\n\nColour: navy\n\nLink: x\nPrice: $5' },
			quantity: null
		});
	});

	it('sends a rename and a new want-count separately', () => {
		expect(
			itemChanges(row, {
				name: 'Wool scarf',
				fields: row.fields,
				want: { count: null }
			})
		).toEqual({
			fields: { name: 'Wool scarf' },
			quantity: { target_value: 1, value: 0, unit: '' }
		});
	});
});
