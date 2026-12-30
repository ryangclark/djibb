// @ts-check
import { describe, expect, it } from 'vitest';
import {
	approxPrice,
	approxTotal,
	claimLine,
	claimStatus,
	givingView,
	giverView,
	localDate,
	lockedView,
	namedLine,
	raiseTarget,
	totalLine
} from './giverView.js';
import {
	emptyClaimRecord,
	formatClaimRecord,
	parseClaimRecord
} from '$lib/records/claimRecord.js';
import { emptyItemFields } from '$lib/records/itemFields.js';

const EX = 'l/ThisExchangeAAAAAAAAA';
const OTHER = 'l/OtherExchangeAAAAAAAA';
const NOW = new Date('2027-03-01T12:00:00Z');
const exchange = {
	id: EX,
	dates: { [EX]: '2027-03-14', [OTHER]: '2026-12-25' },
	timeZone: 'UTC'
};

/**
 * @param {string} id
 * @param {{ name?: string, count?: number | null, received?: boolean, link?: string, price?: string }} [o]
 * @returns {import('$lib/wishlist/items.js').Row}
 */
function item(id, { name = id, count = 1, received = false, link, price = '' } = {}) {
	const target = count ?? 1;
	return {
		id,
		name,
		description: '',
		fields: { ...emptyItemFields(), links: link ? [link] : [], price },
		want: { count },
		quantity: {
			target_value: target,
			...(count === null ? {} : { max_value: count }),
			value: received ? target : 0,
			unit: ''
		},
		received
	};
}

/**
 * @param {string} id
 * @param {string} itemId
 * @param {{ count?: number, exchangeId?: string | null, note?: string, snapshot?: { name: string, link?: string, price?: string } }} [o]
 * @returns {import('./giverView.js').ClaimRow}
 */
function claim(id, itemId, { count = 1, exchangeId = EX, note = '', snapshot } = {}) {
	return {
		id,
		itemId,
		count,
		record: {
			...emptyClaimRecord(),
			notes: note,
			exchangeId,
			snapshot: snapshot
				? { link: '', price: '', ...snapshot }
				: { name: itemId, link: '', price: '' }
		}
	};
}

const none = new Set();

describe('claimStatus', () => {
	it('is claimed before its Exchange’s date, given after, retracted at 0', () => {
		expect(claimStatus(claim('c', 'i'), exchange, NOW)).toBe('claimed');
		expect(claimStatus(claim('c', 'i', { exchangeId: OTHER }), exchange, NOW)).toBe('given');
		expect(claimStatus(claim('c', 'i', { count: 0 }), exchange, NOW)).toBe('retracted');
	});

	it('stays claimed on the day itself, and for an Exchange with no date or one the viewer doesn’t know', () => {
		const onTheDay = new Date('2027-03-14T23:00:00Z');
		expect(claimStatus(claim('c', 'i'), exchange, onTheDay)).toBe('claimed');
		const standing = { id: EX, dates: { [EX]: null } };
		expect(claimStatus(claim('c', 'i'), standing, NOW)).toBe('claimed');
		expect(claimStatus(claim('c', 'i', { exchangeId: 'l/Unknown' }), exchange, NOW)).toBe('claimed');
		expect(claimStatus(claim('c', 'i', { exchangeId: null }), exchange, NOW)).toBe('claimed');
	});
});

describe('giverView', () => {
	it('an unclaimed item is open', () => {
		const [s] = giverView([item('i/a')], [], exchange, NOW, none);
		expect(s).toMatchObject({
			id: 'i/a',
			want: 1,
			claimed: 0,
			taken: false,
			overClaimed: false,
			removed: false,
			mine: []
		});
		expect(claimLine(s)).toBe('');
	});

	it('someone else’s claim on a one-off item makes it Taken', () => {
		const [s] = giverView([item('i/a')], [claim('c1', 'i/a')], exchange, NOW, none);
		expect(s).toMatchObject({ claimed: 1, taken: true, mine: [] });
		expect(claimLine(s)).toBe('Taken');
	});

	it('the viewer’s own claim is theirs, and the item is taken', () => {
		const [s] = giverView(
			[item('i/a')],
			[claim('c1', 'i/a', { note: 'blue' })],
			exchange,
			NOW,
			new Set(['c1'])
		);
		expect(s.taken).toBe(true);
		expect(s.mine).toEqual([
			{
				id: 'c1',
				count: 1,
				status: 'claimed',
				note: 'blue',
				exchangeId: EX,
				snapshot: { name: 'i/a', link: '', price: '' },
				changed: null,
				tampered: false
			}
		]);
		expect(claimLine(s)).toBe('You’re getting this');
	});

	it('says so when someone else is getting it too (GH #208)', () => {
		const want3 = item('i/a', { count: 3 });
		const line = (/** @type {import('./giverView.js').ClaimRow[]} */ rows) =>
			claimLine(giverView([want3], rows, exchange, NOW, new Set(['c1']))[0]);
		expect(line([claim('c1', 'i/a'), claim('c2', 'i/a')])).toBe('You and 1 other');
		expect(line([claim('c1', 'i/a'), claim('c2', 'i/a'), claim('c3', 'i/a', { count: 0 })])).toBe(
			'You and 1 other'
		);
		expect(
			claimLine(
				giverView(
					[item('i/a', { count: null })],
					[claim('c1', 'i/a', { count: 2 }), claim('c2', 'i/a'), claim('c3', 'i/a')],
					exchange,
					NOW,
					new Set(['c1'])
				)[0]
			)
		).toBe('You (2) and 2 others');
	});

	it('a fixed count above 1 reads "1 of 2" until covered, then Taken', () => {
		const want2 = item('i/a', { count: 2 });
		const [one] = giverView([want2], [claim('c1', 'i/a')], exchange, NOW, none);
		expect(one).toMatchObject({ want: 2, claimed: 1, taken: false });
		expect(claimLine(one)).toBe('1 of 2 claimed');
		const [two] = giverView(
			[want2],
			[claim('c1', 'i/a'), claim('c2', 'i/a')],
			exchange,
			NOW,
			none
		);
		expect(two).toMatchObject({ claimed: 2, taken: true });
		expect(claimLine(two)).toBe('Taken');
		// One claim of 2 covers it too.
		const [both] = giverView([want2], [claim('c1', 'i/a', { count: 2 })], exchange, NOW, none);
		expect(both.taken).toBe(true);
	});

	it('over-claimed: more claimed than wanted, nothing retracted', () => {
		const [s] = giverView(
			[item('i/a')],
			[claim('c1', 'i/a'), claim('c2', 'i/a')],
			exchange,
			NOW,
			new Set(['c2'])
		);
		expect(s).toMatchObject({ claimed: 2, taken: true, overClaimed: true });
		expect(s.mine.map((m) => m.status)).toEqual(['claimed']);
		expect(claimLine(s)).toBe('More claimed than wanted (2 of 1)');
		// Everyone else just reads Taken.
		const [other] = giverView(
			[item('i/a')],
			[claim('c1', 'i/a'), claim('c2', 'i/a')],
			exchange,
			NOW,
			new Set(['c9'])
		);
		expect(other.overClaimed).toBe(true);
		expect(claimLine(other)).toBe('Taken');
	});

	it('the owner’s received mark makes it Taken, with no claims at all', () => {
		const [s] = giverView([item('i/a', { received: true })], [], exchange, NOW, none);
		expect(s).toMatchObject({ received: true, taken: true });
		expect(claimLine(s)).toBe('Taken');
	});

	it('an open-ended item is never taken by claims, only by its owner', () => {
		const open = item('i/a', { count: null });
		const [s] = giverView(
			[open],
			[claim('c1', 'i/a'), claim('c2', 'i/a', { count: 3 })],
			exchange,
			NOW,
			none
		);
		expect(s).toMatchObject({ want: null, claimed: 4, taken: false, overClaimed: false });
		expect(claimLine(s)).toBe('Still open · 4 so far');
		const [marked] = giverView([item('i/a', { count: null, received: true })], [], exchange, NOW, none);
		expect(marked.taken).toBe(true);
	});

	it('someone else’s retracted claim counts for nothing', () => {
		const [s] = giverView(
			[item('i/a')],
			[claim('c1', 'i/a', { count: 0 })],
			exchange,
			NOW,
			none
		);
		expect(s).toMatchObject({ claimed: 0, taken: false, mine: [] });
		expect(claimLine(s)).toBe('');
	});

	it('names other givers’ claims only where the service vouched for the name (S7)', () => {
		const forged = claim('c4', 'i/a');
		forged.record.signed = 'a/may';
		const [s] = giverView(
			[item('i/a', { count: null })],
			[
				claim('c1', 'i/a'),
				claim('c2', 'i/a'),
				claim('c3', 'i/a'),
				claim('c5', 'i/a', { count: 0 }),
				forged
			],
			{ ...exchange, named: { c1: 'Aunt May', c3: 'Me', c5: 'Cousin Joe' } },
			NOW,
			new Set(['c3'])
		);
		// Not the viewer's own, not a retracted one, never a forged line.
		expect(s.signedBy).toEqual(['Aunt May']);
		expect(namedLine(s)).toBe('Claimed by Aunt May');
	});

	it('says who claimed, once each, in plain words', () => {
		const at = (/** @type {Record<string, string>} */ named, n = 3) =>
			namedLine(
				giverView(
					[item('i/a', { count: null })],
					Array.from({ length: n }, (_, i) => claim(`c${i}`, 'i/a')),
					{ ...exchange, named },
					NOW,
					none
				)[0]
			);
		expect(at({})).toBe('');
		expect(at({ c0: 'May', c1: 'May' })).toBe('Claimed by May');
		expect(at({ c0: 'May', c1: 'Joe' })).toBe('Claimed by May and Joe');
		expect(at({ c0: 'May', c1: 'Joe', c2: 'Bea' })).toBe('Claimed by May, Joe and Bea');
	});

	describe('the viewer’s own rows read at the count they wrote (S8)', () => {
		it('a 0 someone else wrote: still theirs, at their count, and flagged for a reconcile to restore', () => {
			const [s] = giverView(
				[item('i/a', { count: 3 })],
				[claim('c1', 'i/a', { count: 0, note: 'blue' })],
				exchange,
				NOW,
				new Map([['c1', 2]])
			);
			expect(s).toMatchObject({ claimed: 2, taken: false, myRetracted: [] });
			expect(s.mine).toEqual([
				expect.objectContaining({ id: 'c1', count: 2, status: 'claimed', tampered: true })
			]);
			expect(claimLine(s)).toBe('You’re getting 2');
		});

		it('an inflated row reads at the viewer’s count too', () => {
			const [s] = giverView(
				[item('i/a', { count: 3 })],
				[claim('c1', 'i/a', { count: 9 })],
				exchange,
				NOW,
				new Map([['c1', 1]])
			);
			expect(s).toMatchObject({ claimed: 1, overClaimed: false });
			expect(s.mine[0]).toMatchObject({ count: 1, tampered: true });
		});

		it('a 0 the viewer wrote is their Unclaim: retracted, hidden, and kept only to raise again', () => {
			const [s] = giverView(
				[item('i/a')],
				[claim('c1', 'i/a', { count: 0 })],
				exchange,
				NOW,
				new Map([['c1', 0]])
			);
			expect(s).toMatchObject({ claimed: 0, taken: false, mine: [] });
			expect(s.myRetracted).toEqual([
				expect.objectContaining({ id: 'c1', count: 0, status: 'retracted', tampered: false })
			]);
			expect(claimLine(s)).toBe('');
		});

		it('the viewer’s Unclaim not yet seen by the service: their own write stands (the screen hands it in)', () => {
			// The row reads 1 (the push hasn't landed); the viewer wrote 0.
			const [s] = giverView(
				[item('i/a')],
				[claim('c1', 'i/a', { count: 1 })],
				exchange,
				NOW,
				new Map([['c1', 0]])
			);
			expect(s).toMatchObject({ claimed: 0, taken: false, mine: [] });
		});

		it('with no count known (the service down), the row reads as it is', () => {
			const [s] = giverView(
				[item('i/a')],
				[claim('c1', 'i/a', { count: 0 })],
				exchange,
				NOW,
				new Map([['c1', null]])
			);
			expect(s).toMatchObject({ taken: false, mine: [] });
			expect(s.myRetracted).toHaveLength(1);
		});
	});

	describe('given: once the occasion is over where the viewer is (S8)', () => {
		it('the viewer’s claim reads given and the item no longer looks taken (GH #112)', () => {
			const after = new Date('2027-03-20T12:00:00Z');
			const [s] = giverView([item('i/a')], [claim('c1', 'i/a')], exchange, after, new Set(['c1']));
			expect(s).toMatchObject({ claimed: 0, given: 1, taken: false });
			expect(s.mine[0].status).toBe('given');
			expect(claimLine(s)).toBe('You gave this');
			// Someone else's given claim says nothing at all.
			const [other] = giverView([item('i/a')], [claim('c1', 'i/a')], exchange, after, none);
			expect(other.taken).toBe(false);
			expect(claimLine(other)).toBe('');
		});

		it('the occasion is a calendar date: given once it is over in the viewer’s own zone', () => {
			const c = claim('c', 'i');
			// 03:00 UTC on the 15th: still the 14th in Los Angeles, the 15th in UTC.
			const early = new Date('2027-03-15T03:00:00Z');
			expect(claimStatus(c, { ...exchange, timeZone: 'America/Los_Angeles' }, early)).toBe(
				'claimed'
			);
			expect(claimStatus(c, { ...exchange, timeZone: 'UTC' }, early)).toBe('given');
			// 12:00 UTC on the 14th: already the 15th in Auckland.
			const noon = new Date('2027-03-14T12:00:00Z');
			expect(claimStatus(c, { ...exchange, timeZone: 'Pacific/Auckland' }, noon)).toBe('given');
			expect(claimStatus(c, { ...exchange, timeZone: 'UTC' }, noon)).toBe('claimed');
		});

		it('the Exchange’s own time zone wins over the viewer’s, so every giver agrees', () => {
			const c = claim('c', 'i');
			const early = new Date('2027-03-15T03:00:00Z');
			const inLA = { ...exchange, timeZone: 'UTC', timeZones: { [EX]: 'America/Los_Angeles' } };
			expect(claimStatus(c, inLA, early)).toBe('claimed');
			const noZone = { ...exchange, timeZone: 'UTC', timeZones: { [EX]: null } };
			expect(claimStatus(c, noZone, early)).toBe('given');
		});

		it('a claim from another Exchange is given when the service says so, and no longer counts toward taken', () => {
			const LAST = 'l/LastYearExchangeAAAAA';
			const rows = [
				claim('c1', 'i/a', { exchangeId: LAST }),
				claim('c2', 'i/a', { exchangeId: LAST })
			];
			// Unknown to this screen: claimed, so taken.
			const [before] = giverView([item('i/a', { count: 2 })], rows, exchange, NOW, new Set(['c2']));
			expect(before).toMatchObject({ claimed: 2, taken: true, others: 1 });
			const [after] = giverView(
				[item('i/a', { count: 2 })],
				rows,
				{ ...exchange, given: new Set(['c1', 'c2']) },
				NOW,
				new Set(['c2'])
			);
			expect(after).toMatchObject({ claimed: 0, taken: false, others: 0, overClaimed: false });
			expect(after.mine[0].status).toBe('given');
			expect(claimLine(after)).toBe('You gave this');
			// A retracted row stays retracted.
			expect(
				claimStatus(claim('c3', 'i/a', { count: 0 }), { ...exchange, given: new Set(['c3']) }, NOW)
			).toBe('retracted');
		});

		it('localDate: the calendar date in a zone', () => {
			const t = new Date('2027-01-01T05:00:00Z');
			expect(localDate(t, 'UTC')).toBe('2027-01-01');
			expect(localDate(t, 'America/New_York')).toBe('2027-01-01');
			expect(localDate(t, 'America/Los_Angeles')).toBe('2026-12-31');
		});
	});

	it('a given claim from an older Exchange doesn’t make the item taken this year (ADR 0003, GH #112)', () => {
		const [s] = giverView(
			[item('i/a')],
			[claim('c1', 'i/a', { exchangeId: OTHER })],
			exchange,
			NOW,
			new Set(['c1'])
		);
		expect(s).toMatchObject({ claimed: 0, given: 0, taken: false });
		expect(s.mine[0].status).toBe('given');
	});

	it('counts claims from every Exchange: Claims(W) is shared', () => {
		const later = { id: EX, dates: { [EX]: '2027-03-14', [OTHER]: '2027-12-25' } };
		const [s] = giverView(
			[item('i/a', { count: 2 })],
			[claim('c1', 'i/a'), claim('c2', 'i/a', { exchangeId: OTHER })],
			later,
			NOW,
			none
		);
		expect(s).toMatchObject({ claimed: 2, taken: true });
	});

	it('changed since you claimed: lists what no longer matches, with the old value', () => {
		const now = item('i/a', { name: 'Red scarf', link: 'https://b.test', price: '$30' });
		const [s] = giverView(
			[now],
			[
				claim('c1', 'i/a', {
					snapshot: { name: 'Blue scarf', link: 'https://a.test', price: '$30' }
				})
			],
			exchange,
			NOW,
			new Set(['c1'])
		);
		expect(s.mine[0].changed).toEqual({ name: 'Blue scarf', link: 'https://a.test' });
		const [same] = giverView(
			[now],
			[
				claim('c1', 'i/a', {
					snapshot: { name: 'Red scarf', link: 'https://b.test', price: '$30' }
				})
			],
			exchange,
			NOW,
			new Set(['c1'])
		);
		expect(same.mine[0].changed).toBeNull();
	});

	it('only the viewer’s own claims carry a "changed" check', () => {
		const [s] = giverView(
			[item('i/a', { name: 'New name' })],
			[claim('c1', 'i/a', { snapshot: { name: 'Old name' } })],
			exchange,
			NOW,
			none
		);
		expect(s.mine).toEqual([]);
	});

	it('removed: the viewer’s claim on an item gone from the list is listed after the items, named from its snapshot', () => {
		const states = giverView(
			[item('i/a')],
			[
				claim('c1', 'i/gone', { snapshot: { name: 'Lamp' } }),
				claim('c2', 'i/other-gone')
			],
			exchange,
			NOW,
			new Set(['c1'])
		);
		expect(states.map((s) => [s.id, s.removed])).toEqual([
			['i/a', false],
			['i/gone', true]
		]);
		expect(states[1]).toMatchObject({ row: null, name: 'Lamp', taken: false });
		expect(states[1].mine[0]).toMatchObject({ id: 'c1', status: 'claimed', changed: null });
		expect(claimLine(states[1])).toBe('Removed from the list');
	});

	it('only the viewer’s own claims bring a removed item back: someone else’s show nothing', () => {
		expect(giverView([], [claim('c1', 'i/gone')], exchange, NOW, none)).toEqual([]);
	});

	it('a retracted claim on a removed item brings nothing back', () => {
		expect(
			giverView([], [claim('c1', 'i/gone', { count: 0 })], exchange, NOW, new Map([['c1', 0]]))
		).toEqual([]);
	});

	it('removed after the occasion: the gift was given', () => {
		const after = new Date('2027-03-20T12:00:00Z');
		const [s] = giverView([], [claim('c1', 'i/gone')], exchange, after, new Set(['c1']));
		expect(s).toMatchObject({ removed: true, received: false });
		expect(claimLine(s)).toBe('You gave this');
	});

	it('decides standing per claim: a dated claim on the same removed item still reads removed', () => {
		const STANDING = 'l/StandingListAAAAAAAAA';
		const ctx = { id: EX, dates: { [EX]: '2027-03-14', [STANDING]: null }, timeZone: 'UTC' };
		const [s] = giverView(
			[],
			[claim('c1', 'i/gone'), claim('c2', 'i/gone', { exchangeId: STANDING })],
			ctx,
			NOW,
			new Set(['c1', 'c2'])
		);
		expect(s.mine.map((m) => [m.id, m.status])).toEqual([
			['c1', 'claimed'],
			['c2', 'given']
		]);
		expect(s.received).toBe(false);
		expect(claimLine(s)).toBe('Removed from the list');
	});

	it('on a standing list, removed means received: the claim reads given', () => {
		const standing = { id: EX, dates: { [EX]: null }, timeZone: 'UTC' };
		const [s] = giverView([], [claim('c1', 'i/gone')], standing, NOW, new Set(['c1']));
		expect(s).toMatchObject({ removed: true, received: true });
		expect(s.mine[0].status).toBe('given');
		expect(claimLine(s)).toBe('Marked received');
	});

	it('maps browsed items to their master ids (lenses, S14)', () => {
		const [s] = giverView(
			[item('i/lens-copy')],
			[claim('c1', 'i/master')],
			exchange,
			NOW,
			none,
			(id) => (id === 'i/lens-copy' ? 'i/master' : id)
		);
		expect(s).toMatchObject({ id: 'i/master', taken: true });
	});

	it('keeps the list’s order', () => {
		const states = giverView(
			[item('i/b'), item('i/a'), item('i/c')],
			[claim('c1', 'i/a')],
			exchange,
			NOW,
			none
		);
		expect(states.map((s) => s.id)).toEqual(['i/b', 'i/a', 'i/c']);
	});

	it('says how many the viewer is getting when it’s more than one', () => {
		const [s] = giverView(
			[item('i/a', { count: 3 })],
			[claim('c1', 'i/a', { count: 2 })],
			exchange,
			NOW,
			new Set(['c1'])
		);
		expect(claimLine(s)).toBe('You’re getting 2');
	});
});

describe('raiseTarget: claiming again raises your own row (GH #118)', () => {
	/** @param {import('./giverView.js').ClaimRow[]} rows @param {Map<string, number | null>} mine */
	const view = (rows, mine, row = item('i/a', { count: 3 })) =>
		giverView([row], rows, exchange, NOW, mine)[0];

	it('raises the viewer’s live claim with the same note', () => {
		const s = view([claim('c1', 'i/a', { note: 'blue' })], new Map([['c1', 1]]));
		expect(raiseTarget(s, 'blue', EX)).toEqual({ id: 'c1', count: 1 });
	});

	it('a multi-line note, as it round-trips through the row’s text, still raises the row', () => {
		const note = 'The blue one\nfrom Target, size M';
		const record = parseClaimRecord(
			formatClaimRecord({
				...emptyClaimRecord(),
				notes: note,
				exchangeId: EX,
				snapshot: { name: 'i/a', link: '', price: '' }
			})
		);
		const row = { id: 'c1', itemId: 'i/a', count: 1, record };
		const s = view([row], new Map([['c1', 1]]));
		expect(s.mine[0].note).toBe(note);
		expect(raiseTarget(s, note, EX)).toEqual({ id: 'c1', count: 1 });
	});

	it('leaves a live claim already past Planned alone: one more is its own (GH #226)', () => {
		const s = view([claim('c1', 'i/a'), claim('c2', 'i/a')], new Map([['c1', 1], ['c2', 1]]));
		expect(raiseTarget(s, '', EX, (id) => id === 'c1')).toEqual({ id: 'c2', count: 1 });
		expect(raiseTarget(s, '', EX, () => true)).toBeNull();
	});

	it('brings back a claim the viewer retracted, from 0', () => {
		const s = view([claim('c1', 'i/a', { count: 0 })], new Map([['c1', 0]]));
		expect(raiseTarget(s, '', EX)).toEqual({ id: 'c1', count: 0 });
	});

	it('prefers the live claim over a retracted one', () => {
		const s = view(
			[claim('c0', 'i/a', { count: 0 }), claim('c1', 'i/a')],
			new Map([
				['c0', 0],
				['c1', 1]
			])
		);
		expect(raiseTarget(s, '', EX)).toEqual({ id: 'c1', count: 1 });
	});

	it('a new row for a different note, another Exchange’s claim, a changed item, or someone else’s', () => {
		expect(raiseTarget(view([claim('c1', 'i/a', { note: 'blue' })], new Map([['c1', 1]])), 'red', EX)).toBeNull();
		expect(
			raiseTarget(view([claim('c1', 'i/a', { exchangeId: 'l/Elsewhere' })], new Map([['c1', 1]])), '', EX)
		).toBeNull();
		expect(
			raiseTarget(
				view([claim('c1', 'i/a', { snapshot: { name: 'Old name' } })], new Map([['c1', 1]])),
				'',
				EX
			)
		).toBeNull();
		expect(raiseTarget(view([claim('c1', 'i/a')], new Map()), '', EX)).toBeNull();
	});
});

describe('lockedView (the ✓ lock, ADR 0005 GH #115)', () => {
	const mine = new Map([['c1', 1]]);

	it('reads my claim as anyone else’s: taken shows, “You’re getting this” doesn’t', () => {
		const [s] = lockedView(giverView([item('i/a')], [claim('c1', 'i/a')], exchange, NOW, mine));
		expect(s.mine).toEqual([]);
		expect(s.taken).toBe(true);
		expect(claimLine(s)).toBe('Taken');
	});

	it('counts my claim among the others, so the numbers don’t change', () => {
		const states = giverView(
			[item('i/a', { count: 3 }), item('i/open', { count: null })],
			[claim('c1', 'i/a'), claim('c2', 'i/open'), claim('c3', 'i/open')],
			exchange,
			NOW,
			new Map([
				['c1', 1],
				['c2', 1]
			])
		);
		const [a, open] = lockedView(states);
		expect(claimLine(a)).toBe('1 of 3 claimed');
		expect(claimLine(open)).toBe('Still open · 2 so far');
		expect(open.others).toBe(2);
	});

	it('hides what only my claims bring: removed items, my given ones', () => {
		const states = giverView(
			[item('i/a')],
			[claim('c1', 'i/gone', { snapshot: { name: 'Gone' } }), claim('c2', 'i/a', { exchangeId: OTHER })],
			exchange,
			NOW,
			new Map([
				['c1', 1],
				['c2', 1]
			])
		);
		const locked = lockedView(states);
		expect(locked.map((s) => s.id)).toEqual(['i/a']);
		expect(claimLine(locked[0])).toBe('');
	});
});

describe('approxPrice and approxTotal', () => {
	it('reads a rough amount from a price as typed', () => {
		expect(approxPrice('$40')).toEqual({ amount: 40, symbol: '$' });
		expect(approxPrice('about £25.50')).toEqual({ amount: 25.5, symbol: '£' });
		expect(approxPrice('$1,299')).toEqual({ amount: 1299, symbol: '$' });
		expect(approxPrice('€12,50')).toEqual({ amount: 12.5, symbol: '€' });
		expect(approxPrice('$20-30')).toEqual({ amount: 25, symbol: '$' });
		expect(approxPrice('20 to 40')).toEqual({ amount: 30, symbol: '' });
		expect(approxPrice('cheap')).toBe(null);
		expect(approxPrice('')).toBe(null);
	});

	it('prefers the number with the currency sign, and reads European separators', () => {
		expect(approxPrice('2 for $30')).toEqual({ amount: 30, symbol: '$' });
		expect(approxPrice('1.299,99 €')).toEqual({ amount: 1299.99, symbol: '€' });
		expect(approxPrice('€1.299')).toEqual({ amount: 1.299, symbol: '€' });
		expect(approxPrice('1.000.000')).toEqual({ amount: 1000000, symbol: '' });
	});

	it('knows a few written currencies: CHF, kr, R$', () => {
		expect(approxPrice('CHF 45')).toEqual({ amount: 45, symbol: 'CHF' });
		expect(approxPrice('300 kr')).toEqual({ amount: 300, symbol: 'kr' });
		expect(approxPrice('R$ 99,90')).toEqual({ amount: 99.9, symbol: 'R$' });
		expect(totalLine(approxTotal([{ price: 'CHF 45', count: 1 }]))).toBe('About CHF 45');
		// Documented limits: "a dozen" has no number; "$5 each" isn't multiplied.
		expect(approxPrice('a dozen')).toBe(null);
		expect(approxPrice('$5 each')).toEqual({ amount: 5, symbol: '$' });
	});

	it('sums price × count, and says what it couldn’t price', () => {
		const t = approxTotal([
			{ price: '$20', count: 2 },
			{ price: 'about $15', count: 1 },
			{ price: '', count: 1 }
		]);
		expect(t).toEqual({ amount: 55, symbol: '$', priced: 2, unpriced: 1 });
		expect(totalLine(t)).toBe('About $55 · 1 without a price');
	});

	it('says nothing with no prices, and no symbol for mixed currencies', () => {
		expect(totalLine(approxTotal([{ price: '', count: 1 }]))).toBe('');
		const mixed = approxTotal([
			{ price: '$20', count: 1 },
			{ price: '£10', count: 1 }
		]);
		expect(mixed.symbol).toBe(null);
		expect(totalLine(mixed)).toBe('About 30, mixed currencies');
	});
});

describe('givingView (the Giving tab, GH #123)', () => {
	const W1 = 'l/MayWishlistAAAAAAAAAA';
	const W2 = 'l/JoeWishlistAAAAAAAAAA';
	const context = { dates: exchange.dates, timeZones: {}, timeZone: 'UTC' };

	/** @param {Partial<import('./giverView.js').GivingSource>} o */
	const source = (o) => ({
		wishlistId: W1,
		person: 'Aunt May',
		href: '/exchanges/x/people/may',
		items: [],
		claimRows: [],
		mine: new Map(),
		given: new Set(),
		...o
	});

	/**
	 * @param {string} id
	 * @param {string} wishlistId
	 * @param {string} itemId
	 * @param {{ name?: string, price?: string, forName?: string }} [o]
	 */
	const maybe = (id, wishlistId, itemId, { name = itemId, price = '', forName = 'Someone' } = {}) => ({
		id,
		name,
		record: {
			...emptyGivingRowLike(),
			forName,
			wishlistId,
			itemId,
			price
		}
	});

	it('groups my live claims by person, alphabetical, each with an approximate total', () => {
		const out = givingView({
			sources: [
				source({
					wishlistId: W2,
					person: 'Cousin Joe',
					items: [item('i/kite', { name: 'Kite', price: '$30' })],
					claimRows: [claim('j1', 'i/kite'), claim('other', 'i/kite')],
					mine: new Map([['j1', 1]])
				}),
				source({
					items: [
						item('i/scarf', { name: 'Scarf', price: '$20', count: 3 }),
						item('i/mug', { name: 'Mug', price: '' })
					],
					claimRows: [claim('m1', 'i/scarf', { count: 2, note: 'blue' }), claim('m2', 'i/mug')],
					mine: new Map([
						['m1', 2],
						['m2', 1]
					])
				})
			],
			maybes: [],
			...context,
			now: NOW
		});
		expect(out.people.map((p) => p.person)).toEqual(['Aunt May', 'Cousin Joe']);
		const [may, joe] = out.people;
		expect(may.claims.map((c) => [c.name, c.count, c.note, c.status])).toEqual([
			['Scarf', 2, 'blue', 'claimed'],
			['Mug', 1, '', 'claimed']
		]);
		expect(totalLine(may.total)).toBe('About $40 · 1 without a price');
		expect(joe.claims.map((c) => c.id)).toEqual(['j1']);
		expect(may.href).toBe('/exchanges/x/people/may');
	});

	it('keeps given claims apart, out of the totals; retracted ones are nowhere', () => {
		const out = givingView({
			sources: [
				source({
					items: [item('i/scarf', { name: 'Scarf', price: '$20' }), item('i/mug', { name: 'Mug' })],
					claimRows: [
						claim('old', 'i/scarf', { exchangeId: OTHER }),
						claim('gone', 'i/mug', { count: 0 })
					],
					mine: new Map([
						['old', 1],
						['gone', 0]
					])
				})
			],
			maybes: [],
			...context,
			now: NOW
		});
		expect(out.people).toEqual([]);
		expect(out.given.map((g) => [g.person, g.name, g.status])).toEqual([['Aunt May', 'Scarf', 'given']]);
	});

	it('my own stage decides what’s given, else the date does (GH #226)', () => {
		const out = givingView({
			sources: [
				source({
					items: [
						item('i/scarf', { name: 'Scarf', price: '$20' }),
						item('i/mug', { name: 'Mug', price: '$5' }),
						item('i/lamp', { name: 'Lamp' })
					],
					claimRows: [
						claim('early', 'i/scarf'),
						claim('late', 'i/mug', { exchangeId: OTHER }),
						claim('past', 'i/lamp', { exchangeId: OTHER })
					],
					mine: new Map([
						['early', 1],
						['late', 1],
						['past', 1]
					])
				})
			],
			maybes: [maybe('g1', W1, 'i/mug', { name: 'Mug' })],
			stages: new Map([
				['early', 'given'],
				['late', 'bought']
			]),
			...context,
			now: NOW
		});
		expect(out.people.map((p) => [p.total.amount, p.claims.map((c) => [c.id, c.stage])])).toEqual([
			[5, [['late', 'bought']]]
		]);
		expect(out.given.map((c) => [c.id, c.stage]).sort()).toEqual([
			['early', 'given'],
			['past', 'given']
		]);
		// Still to give, so its Maybe stays out of the way.
		expect(out.maybes).toEqual([]);
	});

	it('names a claim on a removed item from its snapshot', () => {
		const out = givingView({
			sources: [
				source({
					claimRows: [claim('m1', 'i/gone', { snapshot: { name: 'Old lamp', price: '$50' } })],
					mine: new Map([['m1', 1]])
				})
			],
			maybes: [],
			...context,
			now: NOW
		});
		expect(out.people[0].claims[0]).toMatchObject({ name: 'Old lamp', price: '$50', removed: true });
	});

	it('Maybes: shown until I claim the item; named from their list when it’s readable', () => {
		const sources = [
			source({
				items: [item('i/scarf', { name: 'Wool scarf', price: '$25' }), item('i/mug', { name: 'Mug' })],
				claimRows: [claim('m1', 'i/mug'), claim('theirs', 'i/scarf')],
				mine: new Map([['m1', 1]])
			})
		];
		const out = givingView({
			sources,
			maybes: [
				maybe('g1', W1, 'i/scarf', { name: 'Scarf', price: '$20' }),
				maybe('g2', W1, 'i/mug', { name: 'Mug' }),
				maybe('g3', W2, 'i/kite', { name: 'Kite', forName: 'Cousin Joe' })
			],
			...context,
			now: NOW
		});
		expect(out.maybes.map((m) => [m.id, m.name, m.price, m.person, m.href, m.onList])).toEqual([
			['g1', 'Wool scarf', '$25', 'Aunt May', '/exchanges/x/people/may', true],
			// No readable source: what was saved, and no way to claim from here.
			['g3', 'Kite', '', 'Cousin Joe', null, null]
		]);
		// Someone else's claim on the scarf doesn't hide my Maybe, and the
		// Maybe changes nothing about it.
		expect(out.people[0].claims.map((c) => c.id)).toEqual(['m1']);
	});

	it('only a live claim hides a Maybe: unclaimed or given (last year) it shows', () => {
		const run = (/** @type {import('./giverView.js').ClaimRow} */ row, /** @type {number} */ count) =>
			givingView({
				sources: [source({ items: [item('i/scarf')], claimRows: [row], mine: new Map([[row.id, count]]) })],
				maybes: [maybe('g1', W1, 'i/scarf')],
				...context,
				now: NOW
			}).maybes.length;
		expect(run(claim('m1', 'i/scarf'), 1)).toBe(0);
		expect(run(claim('m1', 'i/scarf', { count: 0 }), 0)).toBe(1);
		expect(run(claim('m1', 'i/scarf', { exchangeId: OTHER }), 1)).toBe(1);
	});

	it('a Maybe’s Claim opens their list in the Exchange it was saved in, while that still brings W', () => {
		const hrefs = { [EX]: '/exchanges/this/people/may', [OTHER]: '/exchanges/other/people/may' };
		const run = (/** @type {string | null} */ exchangeId) =>
			givingView({
				sources: [source({ items: [item('i/scarf')], href: hrefs[EX], hrefs })],
				maybes: [{ ...maybe('g1', W1, 'i/scarf'), record: { ...maybe('g1', W1, 'i/scarf').record, exchangeId } }],
				...context,
				now: NOW
			}).maybes[0].href;
		expect(run(OTHER)).toBe(hrefs[OTHER]);
		expect(run('l/GoneExchangeAAAAAAAAA')).toBe(hrefs[EX]);
		expect(run(null)).toBe(hrefs[EX]);
	});
});

/** @returns {import('$lib/records/givingRow.js').GivingRow} */
function emptyGivingRowLike() {
	return {
		notes: '',
		forName: '',
		wishlistId: null,
		itemId: null,
		exchangeId: null,
		link: '',
		price: '',
		claimId: null,
		personId: null,
		person: false,
		stage: null,
		extra: []
	};
}
