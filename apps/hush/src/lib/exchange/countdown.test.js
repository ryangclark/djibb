// @ts-check
import { describe, expect, it } from 'vitest';
import { daysLeft, daysText, upcoming } from './countdown.js';

describe('days left (GH #226)', () => {
	it('counts calendar days in the Exchange’s own time zone', () => {
		// Still the 24th in Denver, already the 25th in London.
		const now = new Date('2027-12-25T03:00:00Z');
		expect(daysLeft('2027-12-25', now, 'America/Denver')).toBe(1);
		expect(daysLeft('2027-12-25', now, 'Europe/London')).toBe(0);
		expect(daysLeft('2027-12-24', now, 'Europe/London')).toBe(-1);
	});

	it('isn’t thrown off by a clock change on the way', () => {
		expect(daysLeft('2027-04-01', new Date('2027-03-01T12:00:00Z'), 'America/New_York')).toBe(31);
	});

	it('reads as words', () => {
		expect([0, 1, 10].map(daysText)).toEqual(['today', 'tomorrow', '10 days']);
	});

	it('lists what’s still to come, soonest first', () => {
		const e = (/** @type {string} */ id, /** @type {string | null} */ date) => ({ id, date, timeZone: 'UTC' });
		const now = new Date('2027-12-10T12:00:00Z');
		expect(
			upcoming(
				[e('xmas', '2027-12-25'), e('past', '2027-12-09'), e('standing', null), e('today', '2027-12-10')],
				now
			).map((x) => [x.id, x.days])
		).toEqual([
			['today', 0],
			['xmas', 15]
		]);
	});
});
