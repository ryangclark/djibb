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

	it('W brought as a lens here and as W there: items from both, a page in each, and it waits for both', () => {
		const lensItems = [{ id: 'i/scarf' }];
		const wItems = [{ id: 'i/scarf' }, { id: 'i/kite' }];
		const newer = exchange(NEW, {
			listId: LENS,
			visible: {
				claims: { [LENS]: { claimsId: C, wishlistId: W } },
				mine: { [C]: [] },
				known: { [C]: [] },
				inbox: null
			}
		});
		const older = exchange(OLD, { date: '2027-03-14' });
		const input = (/** @type {boolean} */ wLoaded) => ({
			exchanges: [newer, older],
			readList: (/** @type {string} */ id) =>
				/** @type {any} */ (id === LENS ? lensItems : id === W && wLoaded ? wItems : null),
			readClaims: () => rows,
			storage: new MemoryStorage(),
			accountId: 'a/me'
		});
		// Until W itself loads, nothing: the kite claim must never read as removed.
		expect(givingSources(input(false)).sources).toEqual([]);
		const [src] = givingSources(input(true)).sources;
		expect(src.items.map((r) => r.id)).toEqual(['i/scarf', 'i/kite']);
		expect(src.href).toBe('/exchanges/ChristmasAAAAAAAAAAAA/people/may');
		expect(src.hrefs).toEqual({
			[NEW]: '/exchanges/ChristmasAAAAAAAAAAAA/people/may',
			[OLD]: '/exchanges/BirthdayAAAAAAAAAAAAA/people/may'
		});
	});

	it('a live claim on an item only the other Exchange’s list has reads as claimed, not removed', async () => {
		const { givingView } = await import('$lib/claims/giverView.js');
		const { emptyClaimRecord } = await import('$lib/records/claimRecord.js');
		const { emptyItemFields } = await import('$lib/records/itemFields.js');
		const row = (/** @type {string} */ id) => ({
			id,
			name: id,
			description: '',
			fields: emptyItemFields(),
			want: { count: 1 },
			quantity: { target_value: 1, max_value: 1, value: 0, unit: '' },
			received: false
		});
		const kiteClaim = {
			id: 'r1',
			itemId: 'i/kite',
			count: 1,
			record: { ...emptyClaimRecord(), exchangeId: OLD, snapshot: { name: 'Kite', link: '', price: '' } }
		};
		const newer = exchange(NEW, { date: null, listId: LENS, visible: {
			claims: { [LENS]: { claimsId: C, wishlistId: W } },
			mine: { [C]: ['r1'] }, known: { [C]: ['r1'] }, myCounts: { [C]: { r1: 1 } }, inbox: null
		} });
		const { sources, dates, timeZones } = givingSources({
			exchanges: [newer, exchange(OLD, { date: '2027-12-25' })],
			readList: (id) => /** @type {any} */ (id === LENS ? [row('i/scarf')] : [row('i/scarf'), row('i/kite')]),
			readClaims: () => [kiteClaim],
			storage: new MemoryStorage(),
			accountId: 'a/me'
		});
		const out = givingView({ sources, maybes: [], dates, timeZones, now: new Date('2027-06-01T00:00:00Z') });
		expect(out.people[0].claims).toMatchObject([{ id: 'r1', status: 'claimed', removed: false }]);
		expect(out.given).toEqual([]);
	});

	it('settled: a list that never loads doesn’t take the person away; only loaded lists say what’s removed', async () => {
		const { givingView, totalLine } = await import('$lib/claims/giverView.js');
		const { emptyClaimRecord } = await import('$lib/records/claimRecord.js');
		const { emptyItemFields } = await import('$lib/records/itemFields.js');
		const row = (/** @type {string} */ id) => ({
			id,
			name: id,
			description: '',
			fields: emptyItemFields(),
			want: { count: 1 },
			quantity: { target_value: 1, max_value: 1, value: 0, unit: '' },
			received: false
		});
		const claimOf = (/** @type {string} */ id, /** @type {string} */ itemId, /** @type {string} */ ex, /** @type {string} */ price) => ({
			id,
			itemId,
			count: 1,
			record: { ...emptyClaimRecord(), exchangeId: ex, snapshot: { name: itemId, link: '', price } }
		});
		const claimRowsHere = [
			claimOf('r1', 'i/kite', OLD, '$30'), // made where the (deleted) older lens was
			claimOf('r2', 'i/gone', NEW, '$10') // made here, and gone from the list that loaded
		];
		const visible = (/** @type {string} */ listId) => ({
			claims: { [listId]: { claimsId: C, wishlistId: W } },
			mine: { [C]: ['r1', 'r2'] },
			known: { [C]: ['r1', 'r2'] },
			myCounts: { [C]: { r1: 1, r2: 1 } },
			inbox: null
		});
		const input = (/** @type {boolean} */ settled) => ({
			exchanges: [
				exchange(NEW, { listId: W, visible: visible(W) }),
				exchange(OLD, { date: '2027-12-24', listId: LENS, visible: visible(LENS) })
			],
			// The older lens is deleted: it never loads.
			readList: (/** @type {string} */ id) => /** @type {any} */ (id === W ? [row('i/scarf')] : null),
			readClaims: () => claimRowsHere,
			storage: new MemoryStorage(),
			accountId: 'a/me',
			settled
		});
		expect(givingSources(input(false)).sources).toEqual([]);
		const { sources, dates, timeZones } = givingSources(input(true));
		const out = givingView({ sources, maybes: [], dates, timeZones, now: new Date('2027-06-01T00:00:00Z') });
		expect(out.people).toHaveLength(1);
		expect(out.people[0].claims.map((c) => [c.id, c.status, c.removed])).toEqual([
			['r1', 'claimed', false],
			['r2', 'claimed', true]
		]);
		expect(totalLine(out.people[0].total)).toBe('About $40');
	});

	it.todo(
		'S14 (GH #142): merging a lens with W dedupes items by master id (`resolveMaster`), not row id'
	);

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
