// @ts-check
import { describe, expect, it } from 'vitest';
import {
	defaultSigning,
	exchangeTitle,
	formatExchangeSettings,
	isExchangeDescription,
	parseExchangeSettings
} from './exchangeSettings.js';
import { hasHushMarker } from './hushMarker.js';

describe('isExchangeDescription', () => {
	it('reads the marker only from the trailing key run, never from notes', () => {
		expect(isExchangeDescription('Mode: open\nHush: exchange')).toBe(true);
		expect(isExchangeDescription('Hi\n\nhush :  Exchange')).toBe(true);
		expect(
			isExchangeDescription('Copy this line:\nHush: exchange\nand more notes')
		).toBe(false);
		expect(isExchangeDescription('Hush: wishlist')).toBe(false);
		expect(isExchangeDescription(null)).toBe(false);
	});
});

/** @type {import('./exchangeSettings.js').ExchangeSettings} */
const BIRTHDAY = {
	notes: '',
	date: '2027-03-14',
	timeZone: 'America/Denver',
	mode: 'open',
	signing: 'now',
	organizer: 'Ryan',
	extra: []
};

describe('ExchangeSettings', () => {
	it('round-trips, with the Hush marker', () => {
		const text = formatExchangeSettings(BIRTHDAY);
		expect(text).toBe(
			[
				'Date: 2027-03-14',
				'Time zone: America/Denver',
				'Mode: open',
				'Signing: now',
				'Organizer: Ryan',
				'Hush: exchange'
			].join('\n')
		);
		expect(hasHushMarker(text, 'exchange')).toBe(true);
		expect(parseExchangeSettings(text)).toEqual({
			...BIRTHDAY,
			extra: [{ key: 'Hush', value: 'exchange' }]
		});
	});

	it('keeps notes, and the marker is never duplicated', () => {
		const once = formatExchangeSettings({
			...BIRTHDAY,
			notes: 'Under $40 please.'
		});
		const twice = formatExchangeSettings(parseExchangeSettings(once));
		expect(twice).toBe(once);
		expect(once.match(/Hush:/g)).toHaveLength(1);
		expect(parseExchangeSettings(once).notes).toBe('Under $40 please.');
	});

	it('reads tolerantly: any case, CRLF, spacing', () => {
		const s = parseExchangeSettings(
			'notes\r\n\r\ndate:2027-12-25\r\n TIME ZONE : Europe/London \r\nmode: Assigned\r\nsigning: On the day'
		);
		expect(s).toMatchObject({
			notes: 'notes',
			date: '2027-12-25',
			timeZone: 'Europe/London',
			mode: 'assigned',
			signing: 'on the day'
		});
	});

	it('distrusts values it cannot use, and falls back to safe defaults', () => {
		const s = parseExchangeSettings(
			[
				'Date: 2027-02-30',
				'Time zone: Mars/Olympus',
				'Mode: chaos',
				'Signing: whenever',
				`Organizer: ${'x'.repeat(200)}`
			].join('\n')
		);
		expect(s.date).toBeNull();
		expect(s.timeZone).toBeNull();
		expect(s.mode).toBe('open');
		expect(s.signing).toBe(defaultSigning('open'));
		expect(s.organizer.length).toBeLessThanOrEqual(40);
	});

	it('defaults signing by mode: on the day when names are drawn', () => {
		expect(defaultSigning('assigned')).toBe('on the day');
		expect(defaultSigning('open')).toBe('now');
		expect(parseExchangeSettings('Mode: assigned').signing).toBe('on the day');
	});

	it('reads an empty or missing description as defaults', () => {
		expect(parseExchangeSettings(null)).toEqual({
			notes: '',
			date: null,
			timeZone: null,
			mode: 'open',
			signing: 'now',
			organizer: '',
			extra: []
		});
	});

	it('titles an Exchange by its lasting name and its year', () => {
		expect(exchangeTitle('Test Birthday', BIRTHDAY)).toBe(
			'Test Birthday · 2027'
		);
		expect(exchangeTitle('Test Birthday', { ...BIRTHDAY, date: null })).toBe(
			'Test Birthday'
		);
	});

	it('keeps one line per value, whatever is typed', () => {
		const text = formatExchangeSettings({
			...BIRTHDAY,
			organizer: 'Ryan\nMode: assigned'
		});
		expect(parseExchangeSettings(text).mode).toBe('open');
		expect(parseExchangeSettings(text).organizer).toBe('Ryan Mode: assigned');
	});
});
