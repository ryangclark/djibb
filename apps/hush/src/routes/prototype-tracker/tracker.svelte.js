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
	work: 'Secret Santa',
	none: ''
});
/** For a gift that comes from no Exchange (round 2: the partner, a mom). @type {Exchange} */
const NO_EXCHANGE = { id: 'none', name: 'No exchange', date: '', kind: 'open', limit: null };
export const exchangeOf = (/** @type {string} */ id) =>
	EXCHANGES.find((e) => e.id === id) ?? NO_EXCHANGE;

/**
 * Someone the giver gives to, in the giver's own order. `exchanges` is
 * empty for someone outside every Exchange: they exist only in the tracker.
 *
 * @typedef {{ key: string, name: string, colour: string, exchanges: string[] }} Person
 */

/** @returns {Person[]} */
const people = () => [
	{ key: 'robin', name: 'Robin', colour: 'var(--color-mint)', exchanges: [] },
	{ key: 'elaine', name: 'Mom', colour: 'var(--color-coral)', exchanges: [] },
	{ key: 'linda', name: 'Aunt Linda', colour: 'var(--color-sun)', exchanges: ['xmas'] },
	{ key: 'dad', name: 'Dad', colour: 'var(--color-sky)', exchanges: ['xmas'] },
	{ key: 'nora', name: 'Nora', colour: 'var(--color-lilac)', exchanges: ['xmas'] },
	{ key: 'theo', name: 'Theo', colour: 'var(--color-teal)', exchanges: ['xmas'] },
	{ key: 'jo', name: 'Grandma Jo', colour: 'var(--color-pink)', exchanges: ['xmas', 'jo80'] },
	{ key: 'priya', name: 'Priya', colour: 'var(--color-sun)', exchanges: ['work'] }
];
const personOf = (/** @type {string} */ key) => tracker.people.find((p) => p.key === key);
export const personColour = (/** @type {string} */ key) =>
	personOf(key)?.colour ?? 'var(--color-card)';
export const personName = (/** @type {string} */ key) => personOf(key)?.name ?? key;

/** "something not on Dad’s list", or just "something for Robin". @param {string} key */
export function addPrompt(key) {
	const p = personOf(key);
	return p?.exchanges.length ? `something not on ${p.name}’s list` : `something for ${p?.name}`;
}

/** What sort of row it is, in words. @param {Gift} g */
export const kindTag = (g) =>
	g.kind === 'maybe'
		? g.itemId
			? 'Maybe'
			: 'Idea'
		: g.kind === 'offlist' && personOf(g.person)?.exchanges.length
			? 'Not on their list'
			: '';

/** Turning a Maybe or an idea into a plan. @param {Gift} g */
export const planVerb = (g) => (g.itemId ? 'Claim it' : 'Plan it');

/**
 * One tracked gift. Keyed per claim row, so two claims on the same
 * open-ended item (the honey) are two gifts, each with its own stage,
 * spend and note. `kind`: a claim, a Maybe (no claim yet), or off-list
 * (bought for them, not on any Wishlist). A Maybe with no `itemId` is a
 * loose idea: it was never on a Wishlist.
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
 * @property {string} [link] From their list, when the item has one.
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
		// Outside every Exchange: no Hush list to claim from.
		{ id: 'r1', person: 'robin', exchange: 'none', kind: 'offlist', name: 'Coffee set', itemId: null, est: 60, spent: 58, done: d({ bought: true }), note: 'Shipping to the office', year: 2026 },
		{ id: 'r2', person: 'robin', exchange: 'none', kind: 'offlist', name: 'Hiking socks', itemId: null, est: 24, spent: 24, done: d({ bought: true, arrived: true }), note: '', year: 2026 },
		{ id: 'r3', person: 'robin', exchange: 'none', kind: 'offlist', name: 'Cabin weekend', itemId: null, est: 240, spent: null, done: d(), note: 'Check the last weekend in January', year: 2026 },
		{ id: 'r4', person: 'robin', exchange: 'none', kind: 'maybe', name: 'Massage voucher', itemId: null, est: 90, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'r5', person: 'robin', exchange: 'none', kind: 'maybe', name: 'Board game', itemId: null, est: null, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'e1', person: 'elaine', exchange: 'none', kind: 'offlist', name: 'Jigsaw puzzle', itemId: null, est: 25, spent: 25, done: d({ bought: true, arrived: true }), note: '', year: 2026 },
		// The same gift for someone else: its own row, its own stage.
		{ id: 'e1b', person: 'linda', exchange: 'xmas', kind: 'offlist', name: 'Jigsaw puzzle', itemId: null, est: 25, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'e3', person: 'elaine', exchange: 'none', kind: 'maybe', name: 'Umbrella', itemId: null, est: 20, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'i1', person: 'dad', exchange: 'xmas', kind: 'maybe', name: 'Headlamp', itemId: null, est: null, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'i2', person: 'nora', exchange: 'xmas', kind: 'maybe', name: 'Pottery class', itemId: null, est: 70, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'g14', person: 'jo', exchange: 'xmas', kind: 'claim', name: 'Heated throw', itemId: 'j-4', est: 55, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'g1', person: 'linda', exchange: 'xmas', kind: 'claim', name: 'Stoneware mug set (sage)', itemId: 'm-1', est: 48, spent: 44, done: d({ bought: true }), note: 'Ordered, tracking is in email', link: 'https://example.com/mug-set', year: 2026 },
		{ id: 'g2', person: 'linda', exchange: 'xmas', kind: 'maybe', name: 'L’Occitane hand cream trio', itemId: 'm-4', est: 29, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'g3', person: 'dad', exchange: 'xmas', kind: 'claim', name: 'Raw wildflower honey, 1 lb jar', itemId: 'd-2', copy: '1 of 2', est: 14, spent: 12, done: d({ bought: true, arrived: true, wrapped: true }), note: 'Farmers market, Sat', year: 2026 },
		{ id: 'g4', person: 'dad', exchange: 'xmas', kind: 'claim', name: 'Raw wildflower honey, 1 lb jar', itemId: 'd-2', copy: '2 of 2', est: 14, spent: null, done: d(), note: 'Get the creamed one this time', year: 2026 },
		{ id: 'g5', person: 'dad', exchange: 'xmas', kind: 'claim', name: 'The Longest Silence (fly fishing)', itemId: 'd-5', est: 22, spent: 19, done: d({ bought: true, arrived: true }), note: '', year: 2026 },
		{ id: 'g6', person: 'nora', exchange: 'xmas', kind: 'claim', name: 'Linen pyjamas, size M', itemId: 'n-1', est: 85, spent: null, done: d(), note: 'Wait for the 20% off code?', year: 2026 },
		{ id: 'g7', person: 'nora', exchange: 'xmas', kind: 'offlist', name: 'Wool scarf', itemId: null, est: null, spent: 32, done: d({ bought: true, arrived: true }), note: 'Not on her list. Saw it, had to', year: 2026 },
		{ id: 'g8', person: 'theo', exchange: 'xmas', kind: 'claim', name: 'LEGO Botanical bonsai', itemId: 't-3', est: 50, spent: 46, done: d({ bought: true, arrived: true, wrapped: true }), note: '', year: 2026 },
		{ id: 'g9', person: 'theo', exchange: 'xmas', kind: 'maybe', name: 'Glow-in-the-dark stars', itemId: 't-7', est: 12, spent: null, done: d(), note: '', year: 2026 },
		{ id: 'g10', person: 'theo', exchange: 'xmas', kind: 'offlist', name: 'Advent calendar', itemId: null, est: 8, spent: 8, done: d({ bought: true, arrived: true, given: true }), note: 'Gave early, Dec 1', year: 2026 },
		{ id: 'g11', person: 'jo', exchange: 'jo80', kind: 'claim', name: 'Large-print crossword book', itemId: 'j-1', est: 16, spent: 16, done: d({ bought: true }), note: '', year: 2026 },
		{ id: 'g12', person: 'jo', exchange: 'jo80', kind: 'offlist', name: 'Photo calendar', itemId: null, est: null, spent: null, done: d(), note: 'Ask Mom for the old photos', year: 2026 },
		{ id: 'g13', person: 'priya', exchange: 'work', kind: 'claim', name: 'Desk plant (pothos) + pot', itemId: 'p-2', est: 25, spent: 22, done: d({ bought: true }), note: 'Keep it watered!', link: 'https://example.com/pothos', year: 2026 }
	];
}

/**
 * Round 5: each giftee's own list from their Exchange, as they wrote it.
 * `taken`: someone else has it. People in no Exchange have none.
 *
 * @type {Record<string, { id: string, name: string, price: number | null, link?: string, note?: string, taken?: boolean }[]>}
 */
export const WISHLISTS = {
	linda: [
		{ id: 'm-1', name: 'Stoneware mug set (sage)', price: 48, link: 'https://example.com/mug-set' },
		{ id: 'm-2', name: 'Audiobook subscription', price: 15, taken: true },
		{ id: 'm-3', name: 'Silk pillowcase', price: 40 },
		{ id: 'm-4', name: 'L’Occitane hand cream trio', price: 29 }
	],
	dad: [
		{ id: 'd-1', name: 'Wool beanie, any dark colour', price: 25 },
		{ id: 'd-2', name: 'Raw wildflower honey, 1 lb jar', price: 14, note: 'Always happy to get more!' },
		{ id: 'd-5', name: 'The Longest Silence (fly fishing)', price: 22 },
		{ id: 'd-6', name: 'Cast iron skillet, 10"', price: 45, taken: true }
	],
	nora: [
		{ id: 'n-1', name: 'Linen pyjamas, size M', price: 85, note: 'Oat or sage, not white' },
		{ id: 'n-2', name: 'Bike lights', price: 30 },
		{ id: 'n-3', name: 'Concert tickets (any!)', price: null, taken: true }
	],
	theo: [
		{ id: 't-1', name: 'Dinosaur torch', price: 18 },
		{ id: 't-3', name: 'LEGO Botanical bonsai', price: 50 },
		{ id: 't-7', name: 'Glow-in-the-dark stars', price: 12 }
	],
	jo: [
		{ id: 'j-1', name: 'Large-print crossword book', price: 16 },
		{ id: 'j-2', name: 'Bird seed, the big bag', price: 20, taken: true },
		{ id: 'j-4', name: 'Heated throw', price: 55 }
	],
	priya: [
		{ id: 'p-1', name: 'Hot sauce sampler', price: 24, note: 'The hotter the better' },
		{ id: 'p-2', name: 'Desk plant (pothos) + pot', price: 25, link: 'https://example.com/pothos' },
		{ id: 'p-3', name: 'Fuzzy socks', price: 12 },
		{ id: 'p-4', name: 'Cryptic crossword book', price: 15 }
	]
};

/** Given last year, from the 2025 Christmas: history, not to do. */
export const LAST_YEAR = [
	{ id: 'h1', person: 'dad', name: 'Raw wildflower honey, 1 lb jar', note: 'Same item: it’s on his standing list' },
	{ id: 'h2', person: 'linda', name: 'Beeswax candle', note: '' },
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
	/** Everyone you give to, in your own order. */
	people = $state(people());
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

	/** A person's name as it may show right now. @param {Person} p */
	whoIs(p) {
		const secret = p.exchanges.length > 0 && p.exchanges.every((e) => exchangeOf(e).kind === 'assigned');
		return this.masked && secret ? 'Your Secret Santa' : p.name;
	}

	/** @param {Gift} g @param {Stage} stage */
	setStage(g, stage) {
		// Buying it means it's no longer just a Maybe or an idea.
		if (g.kind === 'maybe' && stage !== 'planned') this.claimMaybe(g);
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
		if (g.kind === 'maybe') this.claimMaybe(g);
		g.done[step] = !g.done[step];
		this.last = `${g.name}: ${step} ${g.done[step] ? '☑' : '☐'}`;
	}
	/**
	 * Prices are off until asked for, and never show over the ✓ lock. They
	 * are only ever what Hush already knows; nothing asks for a missing one.
	 */
	prices = $state(false);
	/** E's action bar: held down to preview. */
	pricesPeek = $state(false);
	get showPrices() {
		return (this.prices || this.pricesPeek) && !this.masked;
	}
	/**
	 * Round 6: after the splash, a one-time pointer at the Gifts button.
	 * 'due' until they first peek or keep gifts on, then 'done' for good.
	 */
	coach = $state(/** @type {'none' | 'due' | 'done'} */ ('none'));
	/**
	 * Round 7 (GH #232), E only: where Gifts sits. `side`: a round button
	 * beside the tabs, taking no height, with Prices and Help in the views
	 * menu. `band`: round 6's row of three above the tabs.
	 */
	bar = $state(/** @type {'side' | 'band'} */ ('side'));
	/**
	 * Round 8 (GH #232): how Gifts is kept on, beside the tabs. `swipe`:
	 * press, then slide up a little. `double`: round 5's second press.
	 */
	keep = $state(/** @type {'swipe' | 'double'} */ ('swipe'));
	/** E's Help: the stage key and a few hints. */
	help = $state(false);
	helpPeek = $state(false);
	get showHelp() {
		return this.help || this.helpPeek;
	}
	/** "~$48", or nothing. @param {Gift} g */
	price(g) {
		const n = g.spent ?? g.est;
		return this.showPrices && n !== null ? `~${money(n)}` : '';
	}
	/** "~$142", with a "+" when some prices aren't known. Ideas don't count. @param {Gift[]} gifts */
	total(gifts) {
		const plans = gifts.filter((g) => g.kind !== 'maybe');
		const known = plans.filter((g) => (g.spent ?? g.est) !== null);
		if (!this.showPrices || !known.length) return '';
		const sum = known.reduce((s, g) => s + (g.spent ?? g.est ?? 0), 0);
		return `~${money(sum)}${known.length < plans.length ? '+' : ''}`;
	}
	/** @param {Gift} g */
	remove(g) {
		const at = this.gifts.findIndex((x) => x.id === g.id);
		if (at >= 0) this.gifts.splice(at, 1);
		this.last = `Removed “${g.name}”`;
		return () => {
			this.gifts.splice(at, 0, g);
			this.last = `Put back “${g.name}”`;
		};
	}
	/** @param {Gift} g @param {string} value */
	setNote(g, value) {
		g.note = value;
		this.last = `${g.name}: note “${value}”`;
	}
	/** @param {Gift} g */
	claimMaybe(g) {
		g.kind = g.itemId ? 'claim' : 'offlist';
		this.last = `${g.itemId ? 'Claimed Maybe' : 'Planned the idea'} “${g.name}”`;
	}
	/** An Undo for whatever happens to this gift next. @param {Gift} g */
	undoFor(g) {
		const before = { kind: g.kind, done: { ...g.done } };
		return () => {
			Object.assign(g, before);
			this.last = `Undid: ${g.name}`;
		};
	}
	/** Moves them up or down your own order. @param {string} key @param {number} to */
	movePerson(key, to) {
		const from = this.people.findIndex((p) => p.key === key);
		if (from < 0 || to < 0 || to >= this.people.length) return;
		const [p] = this.people.splice(from, 1);
		this.people.splice(to, 0, p);
		this.last = `${p.name} is now number ${to + 1}`;
	}
	/** Someone outside every Exchange. @param {string} name @returns {string} their key */
	addPerson(name) {
		const key = `p-${Math.random().toString(36).slice(2, 7)}`;
		const colours = ['teal', 'coral', 'lilac', 'sky', 'pink', 'mint', 'sun'];
		const colour = `var(--color-${colours[this.people.length % colours.length]})`;
		this.people.push({ key, name, colour, exchanges: [] });
		this.last = `Added ${name}, not in any Exchange`;
		return key;
	}
	/**
	 * Claim (or Maybe) an item from their list: a gift that points at it.
	 * @param {string} person @param {{ id: string, name: string, price: number | null, link?: string }} item @param {boolean} maybe
	 */
	fromList(person, item, maybe) {
		const g = this.addOffList({
			person,
			exchange: this.people.find((p) => p.key === person)?.exchanges[0] ?? 'none',
			name: item.name,
			est: item.price,
			idea: maybe
		});
		g.itemId = item.id;
		g.link = item.link;
		if (!maybe) g.kind = 'claim';
		this.last = `${maybe ? 'Maybe' : 'Claimed'} “${item.name}” from ${personName(person)}’s list`;
		return g;
	}
	/** @param {{ person: string, exchange: string, name: string, est?: number | null, idea?: boolean }} x */
	addOffList(x) {
		const g = /** @type {Gift} */ ({
			id: `new-${Math.random().toString(36).slice(2, 7)}`,
			person: x.person,
			exchange: x.exchange,
			kind: x.idea ? 'maybe' : 'offlist',
			name: x.name,
			itemId: null,
			est: x.est ?? null,
			spent: null,
			done: d(),
			note: '',
			year: 2026
		});
		this.gifts.push(g);
		const added = this.gifts[this.gifts.length - 1];
		this.last = `Added ${x.idea ? 'idea' : 'gift'} “${x.name}” for ${personName(x.person)}`;
		return added;
	}
	reset() {
		this.gifts = fixtures();
		this.people = people();
		this.last = 'reset';
	}
}

export const tracker = new Tracker();

/** How many gifts, and how many at each stage. @param {Gift[]} gifts */
export function totals(gifts) {
	/** @type {Record<Stage, number>} */
	const by = { planned: 0, bought: 0, arrived: 0, wrapped: 0, given: 0 };
	for (const g of gifts) by[stageOf(g)]++;
	return { by, count: gifts.length };
}

/** The tracked gifts grouped by person, in your own order. @param {Gift[]} gifts */
export function byPerson(gifts) {
	return tracker.people.map((p) => ({ ...p, gifts: gifts.filter((g) => g.person === p.key) })).filter(
		(p) => p.gifts.length
	);
}
