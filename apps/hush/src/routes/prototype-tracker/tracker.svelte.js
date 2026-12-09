// PROTOTYPE, throwaway (GH #226): the gift tracker's in-memory state.
// No djibb, no persistence: a reload starts over. Every variant reads and
// writes this one store, so flipping variants keeps what you moved.

import { claimsLock } from '$lib/claims/lock.svelte.js';

/** @typedef {'planned' | 'bought' | 'arrived' | 'wrapped' | 'given'} Stage */

/** @type {readonly Stage[]} */
export const STAGES = ['planned', 'bought', 'arrived', 'wrapped', 'given'];

export const STAGE_LABEL = /** @type {Record<Stage, string>} */ ({
	planned: 'Planned',
	bought: 'Bought',
	arrived: 'Arrived',
	wrapped: 'Wrapped',
	given: 'Given'
});

// Stage colours: the look E block colours, in order along the way.
export const STAGE_COLOUR = /** @type {Record<Stage, string>} */ ({
	planned: 'var(--color-card)',
	bought: 'var(--color-sky)',
	arrived: 'var(--color-lilac)',
	wrapped: 'var(--color-pink)',
	given: 'var(--color-mint)'
});

/** The verb for moving a gift on from a stage ("what's next"). */
export const NEXT_VERB = /** @type {Record<Stage, string>} */ ({
	planned: 'Buy',
	bought: 'Wait for it',
	arrived: 'Wrap',
	wrapped: 'Give',
	given: ''
});

export const TODAY = '2026-12-08';

/**
 * @typedef {object} Exchange
 * @property {string} id
 * @property {string} name
 * @property {string} date YYYY-MM-DD
 * @property {'open' | 'assigned'} kind assigned: a Secret Santa draw.
 * @property {number | null} limit
 */

/** @type {Exchange[]} */
export const EXCHANGES = [
	{ id: 'xmas', name: 'Clark Christmas · 2026', date: '2026-12-25', kind: 'open', limit: null },
	{ id: 'jo80', name: 'Grandma Jo’s 80th', date: '2027-01-09', kind: 'open', limit: null },
	{ id: 'work', name: 'Studio Secret Santa', date: '2026-12-18', kind: 'assigned', limit: 25 }
];
export const SHORT = /** @type {Record<string, string>} */ ({
	xmas: 'Christmas',
	jo80: 'Jo’s 80th',
	work: 'Secret Santa'
});
export const exchangeOf = (/** @type {string} */ id) =>
	/** @type {Exchange} */ (EXCHANGES.find((e) => e.id === id));

/** @type {{ key: string, name: string, colour: string }[]} */
export const PEOPLE = [
	{ key: 'mum', name: 'Mum', colour: 'var(--color-coral)' },
	{ key: 'dad', name: 'Dad', colour: 'var(--color-sky)' },
	{ key: 'nora', name: 'Nora', colour: 'var(--color-lilac)' },
	{ key: 'theo', name: 'Theo', colour: 'var(--color-teal)' },
	{ key: 'jo', name: 'Grandma Jo', colour: 'var(--color-pink)' },
	{ key: 'priya', name: 'Priya', colour: 'var(--color-sun)' }
];
export const personColour = (/** @type {string} */ key) =>
	PEOPLE.find((p) => p.key === key)?.colour ?? 'var(--color-card)';
export const personName = (/** @type {string} */ key) =>
	PEOPLE.find((p) => p.key === key)?.name ?? key;

/**
 * One tracked gift. Keyed per claim row, so two claims on the same
 * open-ended item (the honey) are two gifts, each with its own stage,
 * spend and note. `kind`: a claim, a Maybe (no claim yet), or off-list
 * (bought for them, not on any Wishlist).
 *
 * @typedef {object} Gift
 * @property {string} id
 * @property {string} person
 * @property {string} exchange
 * @property {'claim' | 'maybe' | 'offlist'} kind
 * @property {string} name
 * @property {string | null} itemId
 * @property {string} [copy] "1 of 2" for a second claim on an open-ended item.
 * @property {number | null} est The list's price, or the giver's guess.
 * @property {number | null} spent What it actually cost.
 * @property {Record<'bought' | 'arrived' | 'wrapped' | 'given', boolean>} done
 * @property {string} note
 * @property {number} year
 */

const d = (/** @type {Partial<Record<'bought' | 'arrived' | 'wrapped' | 'given', boolean>>} */ x = {}) => ({
	bought: false,
	arrived: false,
	wrapped: false,
	given: false,
	...x
});

/** @returns {Gift[]} */
function fixtures() {
	return [
		{ id: 'g1', person: 'mum', exchange: 'xmas', kind: 'claim', name: 'Stoneware mug set (sage)', itemId: 'm-1', est: 48, spent: 44, done: d({ bought: true }), note: 'Ordered from Heath, tracking in email', year: 2026 },
		{ id: 'g2', person: 'mum', exchange: 'xmas', kind: 'maybe', name: 'L’Occitane hand cream trio', itemId: 'm-4', est: 29, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'g3', person: 'dad', exchange: 'xmas', kind: 'claim', name: 'Raw wildflower honey, 1 lb jar', itemId: 'd-2', copy: '1 of 2', est: 14, spent: 12, done: d({ bought: true, arrived: true, wrapped: true }), note: 'Farmers market, Sat', year: 2026 },
		{ id: 'g4', person: 'dad', exchange: 'xmas', kind: 'claim', name: 'Raw wildflower honey, 1 lb jar', itemId: 'd-2', copy: '2 of 2', est: 14, spent: null, done: d(), note: 'Get the creamed one this time', year: 2026 },
		{ id: 'g5', person: 'dad', exchange: 'xmas', kind: 'claim', name: 'The Longest Silence (fly fishing)', itemId: 'd-5', est: 22, spent: 19, done: d({ bought: true, arrived: true }), note: '', year: 2026 },
		{ id: 'g6', person: 'nora', exchange: 'xmas', kind: 'claim', name: 'Linen pyjamas, size M', itemId: 'n-1', est: 85, spent: null, done: d(), note: 'Wait for the 20% off code?', year: 2026 },
		{ id: 'g7', person: 'nora', exchange: 'xmas', kind: 'offlist', name: 'Wool scarf (rust)', itemId: null, est: null, spent: 32, done: d({ bought: true, arrived: true }), note: 'Not on her list. Saw it, had to', year: 2026 },
		{ id: 'g8', person: 'theo', exchange: 'xmas', kind: 'claim', name: 'LEGO Botanical bonsai', itemId: 't-3', est: 50, spent: 46, done: d({ bought: true, arrived: true, wrapped: true }), note: '', year: 2026 },
		{ id: 'g9', person: 'theo', exchange: 'xmas', kind: 'maybe', name: 'Glow-in-the-dark stars', itemId: 't-7', est: 12, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'g10', person: 'theo', exchange: 'xmas', kind: 'offlist', name: 'Advent calendar (chocolate)', itemId: null, est: 8, spent: 8, done: d({ bought: true, arrived: true, given: true }), note: 'Gave early, Dec 1', year: 2026 },
		{ id: 'g11', person: 'jo', exchange: 'jo80', kind: 'claim', name: 'Large-print crossword book', itemId: 'j-1', est: 16, spent: 16, done: d({ bought: true }), note: '', year: 2026 },
		{ id: 'g12', person: 'jo', exchange: 'jo80', kind: 'offlist', name: 'Photo calendar, 80 years', itemId: null, est: 30, spent: null, done: d(), note: 'Ask Mum for the old photos', year: 2026 },
		{ id: 'g13', person: 'priya', exchange: 'work', kind: 'claim', name: 'Desk plant (pothos) + pot', itemId: 'p-2', est: 25, spent: 22, done: d({ bought: true }), note: '$25 limit', year: 2026 }
	];
}

/** Given last year, from the 2025 Christmas: history, not to do. */
export const LAST_YEAR = [
	{ id: 'h1', person: 'dad', name: 'Raw wildflower honey, 1 lb jar', note: 'Same item: it’s on his standing list' },
	{ id: 'h2', person: 'mum', name: 'Beeswax candle', note: '' },
	{ id: 'h3', person: 'nora', name: 'Ceramic ring dish', note: '' }
];

/** @param {Gift} g @returns {Stage} */
export function stageOf(g) {
	if (g.done.given) return 'given';
	if (g.done.wrapped) return 'wrapped';
	if (g.done.arrived) return 'arrived';
	if (g.done.bought) return 'bought';
	return 'planned';
}

/** @param {number | null} n */
export const money = (n) => (n === null || n === undefined ? '' : `$${Math.round(n)}`);

/** Days from today to an Exchange's date. @param {string} date */
export function daysTo(date) {
	const a = Date.UTC(...(/** @type {[number, number, number]} */ (TODAY.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)))));
	const b = Date.UTC(...(/** @type {[number, number, number]} */ (date.split('-').map((x, i) => Number(x) - (i === 1 ? 1 : 0)))));
	return Math.round((b - a) / 86_400_000);
}

class Tracker {
	gifts = $state(fixtures());
	/** Prototype knobs: they decide open questions, not the design. */
	maybes = $state(/** @type {'planned' | 'separate'} */ ('planned'));
	locked = $state(/** @type {'hide' | 'stages'} */ ('hide'));
	/** The last thing done, for the state strip. */
	last = $state('nothing yet');

	/** Gifts this view shows: Maybes only when they count as Planned. */
	get tracked() {
		return this.gifts.filter((g) => this.maybes === 'planned' || g.kind !== 'maybe');
	}
	get maybeList() {
		return this.gifts.filter((g) => g.kind === 'maybe');
	}
	/** The ✓ lock is off: names and items hidden. */
	get masked() {
		return !claimsLock.showing;
	}

	/** A gift's name as it may show right now. @param {Gift} g */
	label(g) {
		return this.masked ? 'A gift' : g.name;
	}
	/** Who it's for as it may show right now (Secret Santa never, locked). @param {Gift} g */
	who(g) {
		if (this.masked && exchangeOf(g.exchange).kind === 'assigned') return 'Your Secret Santa';
		return personName(g.person);
	}

	/** @param {Gift} g @param {Stage} stage */
	setStage(g, stage) {
		const i = STAGES.indexOf(stage);
		for (const s of /** @type {const} */ (['bought', 'arrived', 'wrapped', 'given'])) {
			g.done[s] = STAGES.indexOf(s) <= i;
		}
		this.last = `${g.name}${g.copy ? ` (${g.copy})` : ''} → ${STAGE_LABEL[stage]}`;
	}
	/** @param {Gift} g */
	advance(g) {
		const i = STAGES.indexOf(stageOf(g));
		this.setStage(g, STAGES[i + 1 === STAGES.length ? 0 : i + 1]);
	}
	/** @param {Gift} g @param {'bought' | 'arrived' | 'wrapped' | 'given'} step */
	toggle(g, step) {
		g.done[step] = !g.done[step];
		this.last = `${g.name}: ${step} ${g.done[step] ? '☑' : '☐'}`;
	}
	/** @param {Gift} g @param {string} value */
	setSpent(g, value) {
		const n = value.trim() === '' ? null : Number(value.replace(/[^0-9.]/g, ''));
		g.spent = n === null || Number.isNaN(n) ? null : n;
		this.last = `${g.name}: spent ${money(g.spent) || '—'}`;
	}
	/** @param {Gift} g @param {string} value */
	setNote(g, value) {
		g.note = value;
		this.last = `${g.name}: note “${value}”`;
	}
	/** @param {Gift} g */
	claimMaybe(g) {
		g.kind = 'claim';
		this.last = `Claimed Maybe “${g.name}”`;
	}
	/** @param {{ person: string, exchange: string, name: string, est?: number | null }} x */
	addOffList(x) {
		const g = /** @type {Gift} */ ({
			id: `new-${Math.random().toString(36).slice(2, 7)}`,
			person: x.person,
			exchange: x.exchange,
			kind: 'offlist',
			name: x.name,
			itemId: null,
			est: x.est ?? null,
			spent: null,
			done: d(),
			note: '',
			year: 2026
		});
		this.gifts.push(g);
		this.last = `Added off-list “${x.name}” for ${personName(x.person)}`;
	}
	reset() {
		this.gifts = fixtures();
		this.last = 'reset';
	}
}

export const tracker = new Tracker();

/** Totals over some gifts. @param {Gift[]} gifts */
export function totals(gifts) {
	const est = gifts.reduce((s, g) => s + (g.est ?? g.spent ?? 0), 0);
	const spent = gifts.reduce((s, g) => s + (g.spent ?? 0), 0);
	const left = gifts
		.filter((g) => g.spent === null)
		.reduce((s, g) => s + (g.est ?? 0), 0);
	/** @type {Record<Stage, number>} */
	const by = { planned: 0, bought: 0, arrived: 0, wrapped: 0, given: 0 };
	for (const g of gifts) by[stageOf(g)]++;
	return { est, spent, left, by, count: gifts.length };
}

/** The tracked gifts grouped by person, in PEOPLE order. @param {Gift[]} gifts */
export function byPerson(gifts) {
	return PEOPLE.map((p) => ({ ...p, gifts: gifts.filter((g) => g.person === p.key) })).filter(
		(p) => p.gifts.length
	);
}
