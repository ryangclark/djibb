// @ts-check
import { describe, expect, it } from 'vitest';
import { emptyGivingRow } from '$lib/records/givingRow.js';
import { exchangeFor, giftLabel, readTyped, trackerGrid } from './grid.js';

const NOW = new Date('2027-12-10T12:00:00Z');
const XMAS = 'l/xmas';
const SANTA = 'l/santa';
const OLD = 'l/old';

const exchanges = /** @type {Parameters<typeof trackerGrid>[0]['exchanges']} */ ([
	{ id: XMAS, date: '2027-12-25', timeZone: 'UTC', mode: 'open' },
	{ id: SANTA, date: '2027-12-18', timeZone: 'UTC', mode: 'assigned' },
	{ id: OLD, date: '2027-03-01', timeZone: 'UTC', mode: 'open' }
]);

/** @param {string} name @param {string[]} [at] */
const source = (name, at = [XMAS]) => ({
	wishlistId: `l/${name}`,
	person: name,
	href: `/x/${name}`,
	slotId: `i/slot-${name}`,
	hrefs: Object.fromEntries(at.map((e) => [e, `/x/${name}`])),
	items: [],
	claimRows: [],
	mine: new Map(),
	given: new Set()
});

/** @param {string} id @param {string} who @param {Partial<import('$lib/claims/giverView.js').GivingClaim>} [o] @returns {import('$lib/claims/giverView.js').GivingClaim} */
const claim = (id, who, o) => ({
	id,
	itemId: `i/${id}`,
	name: id,
	price: '',
	count: 1,
	note: '',
	status: 'claimed',
	stage: 'planned',
	removed: false,
	exchangeId: XMAS,
	wishlistId: `l/${who}`,
	person: who,
	href: `/x/${who}`,
	...o
});

/** @param {string} id @param {string} who @returns {import('$lib/claims/giverView.js').GivingMaybe} */
const maybe = (id, who) => ({
	id,
	wishlistId: `l/${who}`,
	itemId: `i/${id}`,
	name: id,
	price: '$5',
	person: who,
	note: '',
	exchangeId: XMAS,
	href: `/x/${who}`,
	onList: true
});

/** @param {string} id @param {Partial<import('$lib/records/givingRow.js').GivingRow>} record */
const entry = (id, record) => ({ id, name: id.slice(2), record: { ...emptyGivingRow(), ...record } });

/** @param {Partial<Parameters<typeof trackerGrid>[0]>} o */
const grid = (o) =>
	trackerGrid({ sources: [], claims: [], maybes: [], gifts: [], people: [], exchanges, now: NOW, ...o });
/** @param {ReturnType<typeof grid>} g */
const shape = (g) => g.columns.map((c) => [c.name, c.gifts.map(giftLabel)]);

describe('trackerGrid (GH #226)', () => {
	it('has a column for everyone in an open Exchange still to come, gifts or not', () => {
		const g = grid({ sources: [source('Nora'), source('Dad'), source('Ex', [OLD])] });
		expect(shape(g)).toEqual([
			['Dad', []],
			['Nora', []]
		]);
	});

	it('lists someone in an assigned Exchange only once there’s a gift for them', () => {
		const sources = [source('Priya', [SANTA]), source('Sam', [SANTA])];
		expect(shape(grid({ sources }))).toEqual([]);
		expect(shape(grid({ sources, claims: [claim('Plant', 'Priya', { exchangeId: SANTA })] }))).toEqual([
			['Priya', ['Plant']]
		]);
	});

	it('puts plans first, then the ones with a "?", and never moves a gift as its stage changes', () => {
		const run = (/** @type {import('./stages.js').Stage} */ stage) =>
			shape(
				grid({
					sources: [source('Dad')],
					claims: [claim('Honey', 'Dad', { stage, count: 2 }), claim('Book', 'Dad')],
					maybes: [maybe('Lamp', 'Dad')],
					gifts: [
						entry('i/Hat', { personId: 'l/Dad' }),
						entry('i/Socks', { personId: 'l/Dad', stage: 'bought' })
					]
				})
			);
		const expected = [['Dad', ['Honey ×2', 'Book', 'Socks', 'Hat?', 'Lamp?']]];
		expect(run('planned')).toEqual(expected);
		expect(run('given')).toEqual(expected);
	});

	it('keeps the giver’s order, then everyone else by name; an order being saved wins', () => {
		const input = {
			sources: [source('Nora'), source('Dad'), source('Aunt May')],
			people: [
				entry('i/Robin', { person: true }),
				entry('i/n', { person: true, wishlistId: 'l/Nora' })
			]
		};
		expect(grid(input).columns.map((c) => [c.key, c.rowId, c.name])).toEqual([
			['i/Robin', 'i/Robin', 'Robin'],
			['l/Nora', 'i/n', 'Nora'],
			['l/Aunt May', null, 'Aunt May'],
			['l/Dad', null, 'Dad']
		]);
		expect(grid({ ...input, order: ['l/Dad', 'i/Robin'] }).columns.map((c) => c.name)).toEqual([
			'Dad',
			'Robin',
			'Nora',
			'Aunt May'
		]);
	});

	it('never loses a gift whose person it can’t find', () => {
		const g = grid({
			gifts: [entry('i/Socks', { personId: 'i/gone', forName: 'Robin', stage: 'planned' })],
			maybes: [maybe('Kite', 'Joe')],
			people: [entry('i/j', { person: true, wishlistId: 'l/Left' })]
		});
		expect(shape(g)).toEqual([
			['Joe', ['Kite?']],
			['Robin', ['Socks']]
		]);
	});

	it('moves what was given for an occasion that’s over out of the grid; the rest stays', () => {
		const g = grid({
			sources: [source('Dad', [XMAS, OLD])],
			claims: [
				claim('Early', 'Dad', { stage: 'given' }),
				claim('Last year', 'Dad', { stage: 'given', status: 'given', exchangeId: OLD }),
				claim('In the cupboard', 'Dad', { stage: 'wrapped', status: 'given', exchangeId: OLD })
			],
			gifts: [
				entry('i/Cake', { personId: 'l/Dad', stage: 'given', exchangeId: OLD }),
				entry('i/Pen', { personId: 'l/Dad', stage: 'given' })
			]
		});
		expect(shape(g)).toEqual([['Dad', ['Early', 'In the cupboard', 'Pen']]]);
		expect(g.past.map((p) => [p.person, p.name])).toEqual([
			['Dad', 'Last year'],
			['Dad', 'Cake']
		]);
	});

	it('narrows to one Exchange’s people and gifts', () => {
		const g = grid({
			only: XMAS,
			sources: [source('Dad'), source('Nora'), source('Priya', [SANTA])],
			claims: [claim('Honey', 'Dad'), claim('Plant', 'Priya', { exchangeId: SANTA })],
			gifts: [entry('i/Socks', { personId: 'i/Robin', stage: 'planned' })],
			people: [entry('i/Robin', { person: true })]
		});
		expect(shape(g)).toEqual([
			['Dad', ['Honey']],
			['Nora', []]
		]);
	});

	it('totals the plans, not the ones with a "?"', () => {
		const [dad] = grid({
			sources: [source('Dad')],
			claims: [claim('Honey', 'Dad', { price: '$14', count: 2 }), claim('Book', 'Dad')],
			maybes: [maybe('Lamp', 'Dad')]
		}).columns;
		expect(dad.total).toMatchObject({ amount: 28, unpriced: 1 });
	});
});

describe('exchangeFor', () => {
	it('is their next, but a Secret Santa only once there’s a gift for them in it', () => {
		const dates = /** @type {const} */ ([{ id: SANTA, mode: 'assigned' }, { id: XMAS, mode: 'open' }]);
		const sources = [source('Dad', [SANTA, XMAS])];
		const [dad] = grid({ sources }).columns;
		expect(exchangeFor(dad, [...dates], null)).toBe(XMAS);
		expect(exchangeFor(dad, [...dates], SANTA)).toBe(SANTA);
		const [mine] = grid({ sources, claims: [claim('Plant', 'Dad', { exchangeId: SANTA })] }).columns;
		expect(exchangeFor(mine, [...dates], null)).toBe(SANTA);
		expect(exchangeFor({ exchangeIds: [], gifts: [] }, [...dates], null)).toBe(null);
	});
});

describe('readTyped', () => {
	it('takes a "?" at the end as not sure yet', () => {
		expect(readTyped(' Hat? ')).toEqual({ name: 'Hat', sure: false });
		expect(readTyped('Hat ??')).toEqual({ name: 'Hat', sure: false });
		expect(readTyped('Who? A novel')).toEqual({ name: 'Who? A novel', sure: true });
		expect(readTyped(' ? ').name).toBe('');
	});
});
