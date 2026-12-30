// @ts-check
/**
 * Days left until an Exchange's occasion (GH #226), on the Giving tab's
 * countdown line and the Exchanges tab's cards.
 */

import { localDate } from '$lib/claims/giverView.js';

/** @param {string} date `YYYY-MM-DD` */
const dayNumber = (date) => {
	const [y, m, d] = date.split('-').map(Number);
	return Date.UTC(y, m - 1, d) / 86_400_000;
};

/**
 * Whole calendar days from today to `date`, both read in the Exchange's own
 * time zone (the viewer's when it has none): 0 on the day, negative after.
 *
 * @param {string} date `YYYY-MM-DD`
 * @param {Date} now
 * @param {string | null} [timeZone]
 */
export const daysLeft = (date, now, timeZone) =>
	Math.round(dayNumber(date) - dayNumber(localDate(now, timeZone ?? undefined)));

/** "today", "tomorrow", "10 days". @param {number} days Not negative. */
export const daysText = (days) =>
	days === 0 ? 'today' : days === 1 ? 'tomorrow' : `${days} days`;

/**
 * The Exchanges still to come, soonest first. Standing ones (no date) have
 * nothing to count down to.
 *
 * @template {{ date: string | null, timeZone: string | null }} T
 * @param {T[]} exchanges
 * @param {Date} now
 * @returns {(T & { date: string, days: number })[]}
 */
export function upcoming(exchanges, now) {
	return exchanges
		.flatMap((e) => {
			if (!e.date) return [];
			const days = daysLeft(e.date, now, e.timeZone);
			return days >= 0 ? [{ ...e, date: e.date, days }] : [];
		})
		.sort((a, b) => a.days - b.days);
}
