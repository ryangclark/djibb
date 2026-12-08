// @ts-check
import { describe, expect, it } from 'vitest';
import { givingSources } from './givingSources.js';
import { MemoryStorage } from '../auth/memoryStorage.test-helper.js';

const NEW = 'l/ChristmasAAAAAAAAAAAA';
const OLD = 'l/BirthdayAAAAAAAAAAAAA';
const W = 'l/MayWishlistAAAAAAAAAA';
const LENS = 'l/MayListHereAAAAAAAAA';
const C = 'l/ClaimsAAAAAAAAAAAAAAA';

/**
 * @param {string} id
 * @param {{ date?: string | null, name?: string, listId?: string, visible?: any }} [o]
 */
function exchange(id, { date = '2027-12-25', name = 'Aunt May', listId = W, visible } = {}) {
	return {
		id,
		date,
		timeZone: 'Europe/London',
		people: [
			{ id: 'i/me', name: 'Me', you: true, joined: null, listId: 'l/mine' },
			{ id: 'i/may', name, you: false, joined: null, listId }
		],
		view: /** @type {any} */ ({
			exchangeId: id,
			visible: visible ?? {
				claims: { [listId]: { claimsId: C, wishlistId: W } },
				mine: { [C]: ['r1'] },
				known: { [C]: ['r1', 'r2'] },
				myCounts: { [C]: { r1: 2 } },
				given: { [C]: [] },
				inbox: null
			}
		})
	};
}

const items = [{ id: 'i/scarf' }];
const rows = [{ id: 'r1', itemId: 'i/scarf', count: 2, record: /** @type {any} */ ({}) }];

/** @param {Parameters<typeof givingSources>[0]['exchanges']} exchanges */
const run = (exchanges, loaded = true) =>
	givingSources({
		exchanges,
		readList: (id) => (loaded && (id === W || id === LENS) ? /** @type {any} */ (items) : null),
		readClaims: (id) => (loaded && id === C ? rows : null),
		storage: new MemoryStorage(),
		accountId: 'a/me'
	});

describe('givingSources', () => {
	it('turns each Exchange’s reconcile answer into one source per Claims(W)', () => {
		const { sources, dates, timeZones } = run([exchange(NEW)]);
		expect(sources).toHaveLength(1);
		expect(sources[0]).toMatchObject({
			wishlistId: W,
			person: 'Aunt May',
			href: '/exchanges/ChristmasAAAAAAAAAAAA/people/may',
			items,
			claimRows: rows
		});
		expect([...sources[0].mine]).toEqual([['r1', 2]]);
		expect(dates).toEqual({ [NEW]: '2027-12-25' });
		expect(timeZones).toEqual({ [NEW]: 'Europe/London' });
	});

	it('lists a W brought to two Exchanges once, named as in the newest', () => {
		const older = exchange(OLD, {
			date: '2027-03-14',
			name: 'May',
			visible: {
				claims: { [W]: { claimsId: C, wishlistId: W } },
				mine: { [C]: ['r1', 'r3'] },
				known: { [C]: ['r1', 'r2', 'r3'] },
				myCounts: { [C]: { r1: 2, r3: 0 } },
				given: { [C]: ['r9'] },
				inbox: null
			}
		});
		const { sources, dates } = run([exchange(NEW), older]);
		expect(sources).toHaveLength(1);
		expect(sources[0].person).toBe('Aunt May');
		expect([...sources[0].mine].sort()).toEqual([
			['r1', 2],
			['r3', 0]
		]);
		expect([...sources[0].given]).toEqual(['r9']);
		expect(Object.keys(dates).sort()).toEqual([OLD, NEW].sort());
	});

	it('waits for the list and its Claims to load, and for the answer', () => {
		expect(run([exchange(NEW)], false).sources).toEqual([]);
		const noAnswer = exchange(NEW);
		noAnswer.view = null;
		expect(run([noAnswer]).sources).toEqual([]);
	});

	it('reads the list the person brings here, which may be a lens of W', () => {
		const { sources } = run([
			exchange(NEW, {
				listId: LENS,
				visible: {
					claims: { [LENS]: { claimsId: C, wishlistId: W } },
					mine: { [C]: [] },
					known: { [C]: [] },
					inbox: null
				}
			})
		]);
		expect(sources[0]).toMatchObject({ wishlistId: W, items });
	});
});
