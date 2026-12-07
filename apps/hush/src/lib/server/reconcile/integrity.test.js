// @ts-check
/**
 * S7 (issue #135): the pure integrity rules over one Claims(W) and its
 * audit log. The end-to-end twin over the in-memory djibb is in
 * `exchanges.test.js` ("Integrity, named claims and mine (S7)").
 */
import { describe, expect, it } from 'vitest';
import {
	claimLedger,
	integritySteps,
	minesOf,
	myCountsOf,
	planRepairs,
	signerOf
} from './integrity.js';
import { hasSignedLine, withSigned } from '$lib/records/claimRecord.js';

const SERVICE = 'a/hush';
const B = 'a/may';
const C = 'a/joe';
const W = 'l/RyanWishlistAAAAAAAAA';
const CLAIMS = 'l/ClaimsOfRyanAAAAAAAA';
const SECTION = 'g/ClaimsSectionAAAAAAA';
const EX = 'l/TestBirthdayExchangeA';
const ROW_B = 'i/MayClaimAAAAAAAAAAAA';
const ROW_C = 'i/JoeClaimAAAAAAAAAAAA';

/** @param {number} value */
const q = (value) => ({ target_value: 1, unit: '', value });

let seq = 0;
/**
 * @param {string | null} accountId
 * @param {string} name
 * @param {Record<string, unknown>} args
 * @param {string} [status]
 * @returns {import('../djibb/gateway.js').AuditEntry}
 */
const entry = (accountId, name, args, status = 'succeeded') => ({
	seq: ++seq,
	accountId,
	credentialId: null,
	name,
	status,
	args,
	timeServer: null
});

/**
 * @param {string} id
 * @param {string} description
 * @param {number} [count]
 */
const create = (id, description, count = 1) => ({
	item: {
		type: 'item',
		id,
		name: 'i/RyanScarfAAAAAAAAAAA',
		description,
		parent_element_ref: SECTION,
		references_entity_id: W,
		value: { value: count, target_value: 1, unit: '' }
	}
});

const bText = `The blue one\n\nExchange: ${EX}\nSign: now\nItem: Scarf`;
const cText = `\n\nExchange: ${EX}\nSign: never\nItem: Scarf`;

/**
 * @param {{ id: string, description: string, value: import('../djibb/gateway.js').Quantity }[]} rows
 * @param {import('../djibb/gateway.js').AuditEntry[]} audit
 * @returns {import('./snapshot.js').ClaimsEntity}
 */
function claimsEntity(rows, audit) {
	return {
		id: CLAIMS,
		olderIds: [],
		audited: true,
		audit,
		sections: { claims: SECTION, suggestions: 'g/Suggestions' },
		entity: {
			id: CLAIMS,
			name: 'Hush claims',
			description: `Hush claims for: ${W}`,
			rules: {
				authorized_accounts: {
					[SERVICE]: { role: 'owner' },
					[B]: { role: 'checker' },
					[C]: { role: 'checker' }
				},
				default_role: 'restricted',
				set_by: 'user'
			},
			childIds: [SECTION],
			groups: [],
			items: rows.map((r) => ({
				id: r.id,
				name: 'i/RyanScarfAAAAAAAAAAA',
				description: r.description,
				parentId: SECTION,
				referencesEntityId: W,
				value: r.value
			}))
		}
	};
}

describe('claimLedger: who wrote each row, from the audit log', () => {
	it('the author is the first succeeded create; a repeat create of the same id by someone else is a no-op', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText, 2)),
				entry(C, 'createListItem', create(ROW_B, 'mine now', 0))
			],
			SERVICE
		);
		expect(ledger.get(ROW_B)).toEqual({
			author: B,
			authorQuantity: q(2),
			serviceText: false,
			serviceDescription: null
		});
	});

	it('the author’s count is their latest succeeded write; others’ writes and skipped ones don’t count', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText, 1)),
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(3) }),
				entry(C, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) }),
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(5) }, 'skipped'),
				entry(SERVICE, 'setItemQuantity', { itemId: ROW_B, quantity: q(3) })
			],
			SERVICE
		);
		expect(ledger.get(ROW_B)?.authorQuantity).toEqual(q(3));
	});

	it('the text is the service’s once its own setItemFields wrote the description last', () => {
		const ledger = claimLedger(
			[
				entry(C, 'createListItem', create(ROW_C, cText)),
				entry(SERVICE, 'setItemFields', {
					id: ROW_C,
					fields: { description: cText }
				})
			],
			SERVICE
		);
		expect(ledger.get(ROW_C)?.serviceText).toBe(true);
		expect(ledger.get(ROW_C)?.serviceDescription).toBe(cText);
	});

	it('knows nothing of a row whose create it never saw, or one with no author', () => {
		const ledger = claimLedger(
			[
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(1) }),
				entry(null, 'createListItem', create(ROW_C, cText))
			],
			SERVICE
		);
		expect(ledger.get(ROW_B)).toBeUndefined();
		expect(ledger.get(ROW_C)?.author).toBeNull();
	});
});

describe('integritySteps: restore counts, strip and write `Signed:`', () => {
	const audit = () => [
		entry(B, 'createListItem', create(ROW_B, bText, 1)),
		entry(C, 'createListItem', create(ROW_C, `${cText}\nSigned: ${B}`))
	];

	it('restores a count someone else changed to the author’s last value, compare-and-set on what was read', () => {
		const c = claimsEntity(
			[
				{ id: ROW_B, description: withSignedB(bText), value: q(0) },
				{ id: ROW_C, description: cText, value: q(1) }
			],
			[
				...audit(),
				entry(SERVICE, 'setItemFields', {
					id: ROW_B,
					fields: { description: withSignedB(bText) }
				}),
				entry(SERVICE, 'setItemFields', { id: ROW_C, fields: { description: cText } }),
				entry(C, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) })
			]
		);
		expect(integritySteps(c, SERVICE)).toEqual([
			{
				type: 'ensureItemQuantity',
				entityId: CLAIMS,
				itemId: ROW_B,
				value: q(1),
				plannedFrom: q(0),
				// For the check just before the write (review item 4).
				restore: { author: B, seenSeq: c.audit[c.audit.length - 1].seq }
			}
		]);
	});

	it('plans nothing for a row whose rewrite wouldn’t fit djibb’s text limit (the reviewer’s reproduction)', () => {
		// Compact `Item:a` lines read back as `Item: a`: one character more
		// each, so the rewrite outgrows the 20,000 cap and would be refused
		// on every reconcile.
		const head = `Exchange: ${EX}\nSign: never\nSigned:a/may\n`;
		let forged = head;
		while (forged.length + 7 + 6 <= 19_994) forged += 'Item:a\n';
		// The last line is a key line too, padded, so the run reaches the end.
		forged = `${forged}Item:`.padEnd(19_994, 'a');
		expect(forged.length).toBe(19_994);
		expect(hasSignedLine(forged)).toBe(true);
		expect(withSigned(forged, null).length).toBeGreaterThan(20_000);
		const c = claimsEntity(
			[{ id: ROW_C, description: forged, value: q(1) }],
			[entry(C, 'createListItem', create(ROW_C, forged))]
		);
		expect(integritySteps(c, SERVICE)).toEqual([]);
		// It stays anonymous: names never come from row text.
		expect(signerOf({ id: ROW_C, description: forged }, claimLedger(c.audit, SERVICE))).toBeNull();
	});

	it('trusts a description as the service’s only when it is exactly what the service last wrote (a read that raced the write)', () => {
		const forged = `${cText}\nSigned: ${B}`;
		const clean = `Exchange: ${EX}\nSign: never\nItem: Scarf`;
		// The entity was read before the service's rewrite, the log after.
		const audit = [
			entry(C, 'createListItem', create(ROW_C, forged)),
			entry(SERVICE, 'setItemFields', { id: ROW_C, fields: { description: clean } })
		];
		const c = claimsEntity([{ id: ROW_C, description: forged, value: q(1) }], audit);
		const ledger = claimLedger(audit, SERVICE);
		expect(signerOf({ id: ROW_C, description: forged }, ledger)).toBeNull();
		expect(integritySteps(c, SERVICE)).toEqual([
			expect.objectContaining({
				itemId: ROW_C,
				fields: { description: clean },
				plannedFrom: { description: forged }
			})
		]);
	});

	it('can’t be starved: restores and `Sign: now` signings come before strips (25 forged low-id rows plus one zeroed claim)', () => {
		const forgedRows = Array.from({ length: 25 }, (_, i) => ({
			id: `i/0${String(i).padStart(2, '0')}forgedAAAAAAAAAAA`,
			description: `${cText}\nSigned: ${B}`,
			value: q(1)
		}));
		const zeroed = { id: 'i/zzzMayClaimAAAAAAAAA', description: withSignedB(bText), value: q(0) };
		const named = { id: 'i/zzzMayNamedAAAAAAAAA', description: bText, value: q(1) };
		const c = claimsEntity(
			[...forgedRows, zeroed, named],
			[
				...forgedRows.map((r) => entry(C, 'createListItem', create(r.id, r.description))),
				entry(B, 'createListItem', create(zeroed.id, bText)),
				entry(SERVICE, 'setItemFields', {
					id: zeroed.id,
					fields: { description: withSignedB(bText) }
				}),
				entry(C, 'setItemQuantity', { itemId: zeroed.id, quantity: q(0) }),
				entry(B, 'createListItem', create(named.id, bText))
			]
		);
		const steps = integritySteps(c, SERVICE, { maxRows: 20 });
		const rows = new Set(steps.map((s) => /** @type {any} */ (s).itemId));
		expect(rows.size).toBe(20);
		expect(steps).toContainEqual(
			expect.objectContaining({ type: 'ensureItemQuantity', itemId: zeroed.id })
		);
		expect(steps).toContainEqual(
			expect.objectContaining({ type: 'ensureItemFields', itemId: named.id })
		);
		// The strips fill what's left, in id order.
		expect([...rows].filter((id) => id.startsWith('i/0'))).toEqual(
			forgedRows.slice(0, 18).map((r) => r.id)
		);
	});

	it('each W has its own budget: a flood on one W doesn’t starve another', () => {
		const flood = Array.from({ length: 25 }, (_, i) => ({
			id: `i/0${String(i).padStart(2, '0')}forgedAAAAAAAAAAA`,
			description: `${cText}\nSigned: ${B}`,
			value: q(0)
		}));
		const flooded = claimsEntity(
			flood,
			flood.flatMap((r) => [
				entry(C, 'createListItem', create(r.id, r.description)),
				entry(B, 'setItemQuantity', { itemId: r.id, quantity: q(0) })
			])
		);
		const other = {
			...claimsEntity(
				[{ id: ROW_B, description: bText, value: q(0) }],
				[
					entry(B, 'createListItem', create(ROW_B, bText)),
					entry(C, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) })
				]
			),
			id: 'l/ClaimsOfMayAAAAAAAAAA'
		};
		const steps = planRepairs(
			/** @type {any} */ ({
				serviceAccountId: SERVICE,
				claims: { 'l/AAAFirst': flooded, 'l/ZZZSecond': other }
			})
		);
		const onFlooded = steps.flatMap((s) =>
			'entityId' in s && s.entityId === CLAIMS ? [/** @type {any} */ (s).itemId] : []
		);
		expect(new Set(onFlooded).size).toBe(20);
		expect(steps).toContainEqual(
			expect.objectContaining({ type: 'ensureItemQuantity', itemId: ROW_B })
		);
	});

	it('a row its author asked to sign comes first of all', () => {
		const rows = Array.from({ length: 3 }, (_, i) => ({
			id: `i/0${i}forgedAAAAAAAAAAAAA`,
			description: `${cText}\nSigned: ${B}`,
			value: q(0)
		}));
		const mine = { id: 'i/zzzJoeAnonAAAAAAAAAA', description: cText, value: q(1) };
		const c = claimsEntity(
			[...rows, mine],
			[
				...rows.map((r) => entry(C, 'createListItem', create(r.id, r.description))),
				entry(C, 'createListItem', create(mine.id, cText))
			]
		);
		const steps = integritySteps(c, SERVICE, { maxRows: 1, sign: new Set([mine.id]) });
		expect(steps.map((s) => /** @type {any} */ (s).itemId)).toEqual([mine.id]);
	});

	it('repairs at most `maxRows` rows a run, in id order; the rest wait', () => {
		const rows = Array.from({ length: 25 }, (_, i) => ({
			id: `i/Row${String(i).padStart(2, '0')}AAAAAAAAAAAAAAA`,
			description: `${cText}\nSigned: ${B}`,
			value: q(0)
		}));
		const c = claimsEntity(
			rows,
			rows.flatMap((r) => [
				entry(C, 'createListItem', create(r.id, r.description)),
				entry(B, 'setItemQuantity', { itemId: r.id, quantity: q(0) })
			])
		);
		const steps = integritySteps(c, SERVICE, { maxRows: 20 });
		const touched = new Set(steps.map((s) => /** @type {any} */ (s).itemId));
		expect(touched.size).toBe(20);
		expect([...touched].sort()).toEqual(rows.slice(0, 20).map((r) => r.id));
	});

	it('removes a `Signed:` the service didn’t write, and signs a `Sign: now` row with its author', () => {
		const c = claimsEntity(
			[
				{ id: ROW_B, description: bText, value: q(1) },
				{ id: ROW_C, description: `${cText}\nSigned: ${B}`, value: q(1) }
			],
			audit()
		);
		expect(integritySteps(c, SERVICE)).toEqual([
			{
				type: 'ensureItemFields',
				entityId: CLAIMS,
				itemId: ROW_C,
				fields: { description: `Exchange: ${EX}\nSign: never\nItem: Scarf` },
				plannedFrom: { description: `${cText}\nSigned: ${B}` }
			},
			{
				type: 'ensureItemFields',
				entityId: CLAIMS,
				itemId: ROW_B,
				fields: { description: withSignedB(bText) },
				plannedFrom: { description: bText }
			}
		].sort((a, b) => (a.itemId < b.itemId ? -1 : 1)));
	});

	it('a forged name on a `Sign: now` row becomes its author’s own', () => {
		const forged = `${bText.replace('The blue one', '')}\nSigned: ${B}`;
		const c = claimsEntity(
			[{ id: ROW_C, description: forged, value: q(1) }],
			[entry(C, 'createListItem', create(ROW_C, forged))]
		);
		const [step] = integritySteps(c, SERVICE);
		expect(step).toMatchObject({ type: 'ensureItemFields', itemId: ROW_C });
		const text = /** @type {any} */ (step).fields.description;
		expect(text).toContain(`Signed: ${C}`);
		expect(text).not.toContain(B);
	});

	it('leaves the service’s own text alone, and is idempotent: after its writes, nothing is planned', () => {
		const signedB = withSignedB(bText);
		const c = claimsEntity(
			[
				{ id: ROW_B, description: signedB, value: q(1) },
				{ id: ROW_C, description: `Exchange: ${EX}\nSign: never\nItem: Scarf`, value: q(1) }
			],
			[
				...audit(),
				entry(C, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) }),
				entry(SERVICE, 'setItemFields', { id: ROW_B, fields: { description: signedB } }),
				entry(SERVICE, 'setItemFields', {
					id: ROW_C,
					fields: { description: `Exchange: ${EX}\nSign: never\nItem: Scarf` }
				}),
				entry(SERVICE, 'setItemQuantity', { itemId: ROW_B, quantity: q(1) })
			]
		);
		expect(integritySteps(c, SERVICE)).toEqual([]);
	});

	it('plans nothing for a row it can’t attribute (no create in the log), except removing a `Signed:`', () => {
		const c = claimsEntity(
			[
				{ id: ROW_B, description: bText, value: q(0) },
				{ id: ROW_C, description: `${cText}\nSigned: ${B}`, value: q(1) }
			],
			[]
		);
		expect(integritySteps(c, SERVICE)).toEqual([
			expect.objectContaining({
				type: 'ensureItemFields',
				itemId: ROW_C,
				fields: { description: `Exchange: ${EX}\nSign: never\nItem: Scarf` }
			})
		]);
	});

	it('plans nothing on a Claims whose log wasn’t read', () => {
		const c = {
			...claimsEntity(
				[{ id: ROW_C, description: `${cText}\nSigned: ${B}`, value: q(0) }],
				[]
			),
			audited: false
		};
		expect(integritySteps(c, SERVICE)).toEqual([]);
	});

	it('signs a row its author asks to sign, even after the service wrote its text', () => {
		const c = claimsEntity(
			[{ id: ROW_C, description: `Exchange: ${EX}\nSign: never\nItem: Scarf`, value: q(1) }],
			[
				entry(C, 'createListItem', create(ROW_C, cText)),
				entry(SERVICE, 'setItemFields', {
					id: ROW_C,
					fields: { description: `Exchange: ${EX}\nSign: never\nItem: Scarf` }
				})
			]
		);
		expect(integritySteps(c, SERVICE, { sign: new Set([ROW_C]) })).toEqual([
			expect.objectContaining({
				itemId: ROW_C,
				fields: {
					description: `Exchange: ${EX}\nSign: never\nSigned: ${C}\nItem: Scarf`
				}
			})
		]);
	});
});

describe('who a row is signed by, and whose rows are whose', () => {
	it('signerOf: the service’s `Signed:`, or the author of a `Sign: now` row; never a forged line', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText)),
				entry(C, 'createListItem', create(ROW_C, `${cText}\nSigned: ${B}`))
			],
			SERVICE
		);
		expect(signerOf({ id: ROW_B, description: bText }, ledger)).toBe(B);
		expect(
			signerOf({ id: ROW_C, description: `${cText}\nSigned: ${B}` }, ledger)
		).toBeNull();
	});

	it('minesOf: only the caller’s own rows', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText)),
				entry(C, 'createListItem', create(ROW_C, cText)),
				entry(C, 'createListItem', create(ROW_B, cText))
			],
			SERVICE
		);
		expect(minesOf(ledger, B)).toEqual([ROW_B]);
		expect(minesOf(ledger, C)).toEqual([ROW_C]);
		expect(minesOf(ledger, 'a/someone')).toEqual([]);
	});

	it('myCountsOf: each of the caller’s rows at the count they last wrote, never anyone else’s write (S8)', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText, 2)),
				entry(C, 'createListItem', create(ROW_C, cText)),
				// C zeroes B's row: not B's count.
				entry(C, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) }),
				// C retracts their own: C's count is 0.
				entry(C, 'setItemQuantity', { itemId: ROW_C, quantity: q(0) }),
				// A skipped write of B's changed nothing.
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(5) }, 'skipped')
			],
			SERVICE
		);
		expect(myCountsOf(ledger, B)).toEqual({ [ROW_B]: 2 });
		expect(myCountsOf(ledger, C)).toEqual({ [ROW_C]: 0 });
		expect(myCountsOf(ledger, 'a/someone')).toEqual({});
	});

	it('myCountsOf: an author’s retraction to 0, then a re-claim, reads as the latest', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText)),
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) })
			],
			SERVICE
		);
		expect(myCountsOf(ledger, B)).toEqual({ [ROW_B]: 0 });
		const raised = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText)),
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(0) }),
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(1) })
			],
			SERVICE
		);
		expect(myCountsOf(raised, B)).toEqual({ [ROW_B]: 1 });
	});

	it('myCountsOf: reads a count as the client does, whole and never below 0', () => {
		const ledger = claimLedger(
			[
				entry(B, 'createListItem', create(ROW_B, bText)),
				entry(B, 'setItemQuantity', { itemId: ROW_B, quantity: q(2.7) }),
				entry(C, 'createListItem', create(ROW_C, cText)),
				entry(C, 'setItemQuantity', { itemId: ROW_C, quantity: q(-3) })
			],
			SERVICE
		);
		expect(myCountsOf(ledger, B)).toEqual({ [ROW_B]: 2 });
		expect(myCountsOf(ledger, C)).toEqual({ [ROW_C]: 0 });
	});
});

/** @param {string} text */
function withSignedB(text) {
	return text.replace('Sign: now', `Sign: now\nSigned: ${B}`);
}
