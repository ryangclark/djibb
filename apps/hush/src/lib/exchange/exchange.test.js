// @ts-check
import { describe, expect, it } from 'vitest';
import {
	findExchanges,
	joinUrl,
	newSlotItem,
	peopleCards,
	personHref,
	personOf,
	refusalMessage,
	rememberExchange,
	shareText,
	takeJoinCode
} from './exchange.js';
import { MemoryStorage } from '$lib/auth/memoryStorage.test-helper.js';

const EX = 'l/EX';

describe('peopleCards', () => {
	const data = {
		[EX]: { id: EX, child_element_refs: ['i/z', 'i/a', 'g/sec', 'i/gone'] },
		'i/z': { id: 'i/z', type: 'item', name: 'zoe', value: {} },
		'i/a': {
			id: 'i/a',
			type: 'item',
			name: 'Aunt May',
			value: {},
			references_entity_id: 'l/MayWishlist'
		},
		'g/sec': { id: 'g/sec', type: 'group', child_element_refs: ['i/b'] },
		'i/b': { id: 'i/b', type: 'item', name: 'Bob', value: {} },
		'i/gone': {
			id: 'i/gone',
			type: 'item',
			name: 'Gone',
			value: {},
			time_deleted: '2026-12-01'
		}
	};

	it('lists live slots alphabetically, all alike, yours marked', () => {
		expect(peopleCards(data, EX, { mySlotId: 'i/b', slots: null })).toEqual([
			{
				id: 'i/a',
				name: 'Aunt May',
				you: false,
				joined: null,
				listId: 'l/MayWishlist'
			},
			{ id: 'i/b', name: 'Bob', you: true, joined: null, listId: null },
			{ id: 'i/z', name: 'zoe', you: false, joined: null, listId: null }
		]);
	});

	it("shows join status only when the service gave it (the Organizer's view)", () => {
		const cards = peopleCards(data, EX, {
			mySlotId: null,
			slots: [
				{ slotId: 'i/a', joined: true },
				{ slotId: 'i/b', joined: false }
			]
		});
		expect(cards.map((c) => c.joined)).toEqual([true, false, false]);
	});
});

describe('newSlotItem', () => {
	it('is a plain item on the Exchange List, named for the person', () => {
		const item = newSlotItem({
			id: 'i/new',
			listId: EX,
			name: '  Grandma ',
			now: new Date('2026-12-06T00:00:00Z')
		});
		expect(item).toMatchObject({
			id: 'i/new',
			type: 'item',
			name: 'Grandma',
			description: '',
			parent_element_ref: EX,
			references_entity_id: null
		});
	});
});

describe('join links', () => {
	it('carry the code in the fragment, never the path or query', () => {
		expect(joinUrl('https://hush.gifts', 'abc.def.ghi')).toBe(
			'https://hush.gifts/join#abc.def.ghi'
		);
	});

	it("say they're for one person", () => {
		expect(shareText('Grandma', 'Test Birthday · 2027')).toBe(
			'This link is just for Grandma, to join Test Birthday · 2027 on Hush. Please don’t pass it on.'
		);
	});

	it('move the code out of the fragment into this tab, once', () => {
		const session = new MemoryStorage();
		expect(takeJoinCode('#abc.def.ghi', session)).toBe('abc.def.ghi');
		// The page has cleared the fragment; the code is still there for
		// after sign-in.
		expect(takeJoinCode('', session)).toBe('abc.def.ghi');
		expect(takeJoinCode('#other.code.here', session)).toBe('other.code.here');
	});
});

describe('refusalMessage', () => {
	it('explains a reused link and a second slot in plain words', () => {
		expect(refusalMessage('used', {}, { organizer: 'Ryan' })).toBe(
			'Someone has already joined with this link. Each link is for one person. Ask Ryan for a new one if it was meant for you.'
		);
		expect(refusalMessage('elsewhere', { slot: 'Aunt May' }, {})).toBe(
			'You’ve already joined this exchange as Aunt May. If this link is for someone else, they need to open it signed in as themselves.'
		);
	});

	it('never leaves a reason unexplained', () => {
		for (const reason of /** @type {const} */ ([
			'not-found',
			'not-member',
			'not-organizer',
			'invalid-link',
			'closed',
			'joined',
			'gone',
			'busy',
			'slow-down',
			'not-joined',
			'cant-edit',
			'not-shareable',
			null
		])) {
			expect(refusalMessage(reason, {}, {})).toMatch(/\w/);
		}
	});

	it('says plainly why a list can’t be shared', () => {
		expect(refusalMessage('cant-edit', {}, {})).toBe(
			'You can only share a list you can edit.'
		);
		expect(refusalMessage('not-joined', {}, {})).toBe(
			'Take your place in this exchange first, then share your list.'
		);
	});
});

describe('personOf', () => {
	const data = {
		[EX]: { id: EX, child_element_refs: ['i/a', 'i/b'] },
		'i/a': {
			id: 'i/a',
			type: 'item',
			name: 'Aunt May',
			references_entity_id: 'l/MayWishlist'
		},
		'i/b': { id: 'i/b', type: 'item', name: 'Bob' },
		'i/gone': {
			id: 'i/gone',
			type: 'item',
			name: 'Gone',
			references_entity_id: 'l/X',
			time_deleted: '2026-12-01'
		}
	};

	it('gives a participant’s name and the list they share here', () => {
		expect(personOf(data, 'i/a')).toEqual({
			name: 'Aunt May',
			listId: 'l/MayWishlist'
		});
		expect(personOf(data, 'i/b')).toEqual({ name: 'Bob', listId: null });
	});

	it('is null for a removed or unknown person', () => {
		expect(personOf(data, 'i/gone')).toBeNull();
		expect(personOf(data, 'i/nobody')).toBeNull();
	});
});

describe('personHref', () => {
	it('opens a person’s list under their Exchange, by their card’s id', () => {
		expect(personHref('l/EXsuffix', 'i/SLOTsuffix')).toBe(
			'/exchanges/EXsuffix/people/SLOTsuffix'
		);
	});
});

describe('findExchanges', () => {
	it('finds marked Lists among owned and shared ones, remembered ones first', async () => {
		const storage = new MemoryStorage();
		rememberExchange(storage, 'a/me', 'l/joined');
		/** @type {Record<string, string | null>} */
		const descriptions = {
			'l/joined': 'Hush: exchange',
			'l/mine': 'Date: 2027-01-01\nHush: exchange',
			'l/wish': 'Hush: wishlist',
			'l/gone': null
		};
		const found = await findExchanges({
			accountId: 'a/me',
			storage,
			owned: async () => [
				{ id: 'l/mine', type: 'list' },
				{ id: 'l/wish', type: 'list' },
				{ id: 't/x', type: 'template' }
			],
			shared: async () => [{ id: 'l/gone', type: 'list' }],
			readList: async (id) =>
				descriptions[id] == null
					? null
					: { name: id.toUpperCase(), description: descriptions[id] }
		});
		expect(found).toEqual([
			{
				id: 'l/joined',
				name: 'L/JOINED',
				description: 'Hush: exchange'
			},
			{
				id: 'l/mine',
				name: 'L/MINE',
				description: 'Date: 2027-01-01\nHush: exchange'
			}
		]);
	});

	it('forgets a remembered Exchange that is gone, and keeps what it found', async () => {
		const storage = new MemoryStorage();
		rememberExchange(storage, 'a/me', 'l/old');
		const found = await findExchanges({
			accountId: 'a/me',
			storage,
			owned: async () => [],
			shared: async () => [],
			readList: async () => null
		});
		expect(found).toEqual([]);
		expect(storage.getItem('hush:exchanges:a/me')).toBe('[]');
	});
});
