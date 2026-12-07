// @ts-check
/**
 * `loadSnapshot`: every read a reconcile makes, in one place (ADR 0006
 * amendment). The planner and `visibleTo` are pure over what this returns.
 *
 * It also resolves every derived id across key versions, so the pure
 * functions never touch the keyring or the network. A derived entity counts
 * as found only when the service owns it: one at a derived id owned by
 * anyone else reads here as missing, and the `createOwned` step the planner
 * then emits raises the owner check.
 */

import { GatewayError, ownerOf } from '../djibb/gateway.js';
import { parseRosterSlot } from '$lib/records/rosterSlot.js';
import { parseClaimRecord } from '$lib/records/claimRecord.js';
import {
	isExchangeDescription,
	parseExchangeSettings
} from '$lib/records/exchangeSettings.js';

/** @typedef {import('../djibb/gateway.js').EntitySnapshot} EntitySnapshot */
/** @typedef {import('../djibb/gateway.js').AuditEntry} AuditEntry */

/**
 * One derived entity: its id under the current key, the same id under
 * older keys, and the entity if the service owns one at any of them.
 *
 * @typedef {object} DerivedEntity
 * @property {string} id Where it lives: the version it was found at, else
 *   the current version (where it would be created).
 * @property {string[]} olderIds Every other candidate id, for `createOwned`.
 * @property {EntitySnapshot | null} entity
 */

/**
 * @typedef {DerivedEntity & { audit: AuditEntry[] }} AuditedEntity
 */

/**
 * Claims(W) (Hush ADR 0003), with the ids its two sections have or would
 * be created at (ADR 0006 §Sections are derived too), so the planner can
 * create it whole without touching the keyring.
 *
 * `audited`: its whole audit log was read this run (a full reconcile, or
 * the sign call). Only then does `audit` say who wrote what; an empty
 * `audit` without it means "not read", never "nobody wrote anything", so
 * the integrity rules (`integrity.js`) plan nothing on it.
 *
 * @typedef {AuditedEntity & { sections: { claims: string, suggestions: string }, audited?: boolean }} ClaimsEntity
 */

/**
 * A participant slot's verified binding, recorded in the roster after the
 * edit-access proof (ADR 0002 GH #112). The only source the service trusts
 * for who is in an Exchange.
 *
 * @typedef {object} Binding
 * @property {string} slotId The participant's item id on the Exchange List.
 * @property {string | null} accountId `null` for a slot with no account (a child).
 * @property {string | null} wishlistId The master Wishlist this participant brought.
 * @property {string | null} lensId The lens, when they share one.
 */

/**
 * A participant's shared list as the service sees it: its rules, so the
 * planner knows whether the service is `admin` there (the participant's
 * client grants that when they link it, GH #125) and whether the person
 * who linked it may share it (`admin` or `owner`); and its role log, so a
 * revoke takes back only a `viewer` the service granted.
 *
 * Its `workspaceId` too: a list filed under a Workspace has keepers the
 * service can't see, so its Claims fail closed (GH #204).
 *
 * @typedef {{ rules: import('../djibb/gateway.js').AuthorizationRules, roleLog: RoleEvent[], workspaceId?: string | null }} SharedList
 */

/**
 * One succeeded, rule-changing entry of a shared list's audit log, oldest
 * first. Only these are kept: every other entry (whose args hold item
 * text) is dropped as it is read, so the snapshot never holds a list's
 * items (ADR 0002 never-do #2).
 *
 * @typedef {object} RoleEvent
 * @property {string | null} author The authenticated author (GH #111).
 * @property {string} name The mutator.
 * @property {string | null} target `targetAccountId`, for the per-member mutators.
 * @property {string | null} role The role written, for `changeMemberRole`.
 */

/**
 * Every mutator that can change an entity's `authorization_rules`
 * (`packages/protocol/src/list/mutators/*` that write them).
 */
export const RULE_MUTATORS = new Set([
	'acceptInvitation',
	'changeMemberRole',
	'claimEntity',
	'createWorkspace',
	'initFromTemplate',
	'initList',
	'leaveMember',
	'mintFromBlank',
	'relinquishOwnershipOnPurge',
	'removeMember',
	'setListAuthRules',
	'transferOwnership'
]);

/**
 * @param {AuditEntry[]} audit
 * @returns {RoleEvent[]}
 */
export function roleLogOf(audit) {
	return audit
		.filter((e) => e.status === 'succeeded' && RULE_MUTATORS.has(e.name))
		.map((e) => ({
			author: e.accountId,
			name: e.name,
			target:
				typeof e.args?.targetAccountId === 'string'
					? e.args.targetAccountId
					: null,
			role: typeof e.args?.role === 'string' ? e.args.role : null
		}));
}

/**
 * One trusted line of the roster (`records/rosterSlot.js`): a slot's link
 * generation and binding, with the item it lives in and its description as
 * read, for compare-and-set writes.
 *
 * @typedef {import('$lib/records/rosterSlot.js').RosterSlot & {
 *   slotId: string,
 *   itemId: string,
 *   description: string
 * }} RosterSlotRow
 */

/**
 * @typedef {object} Snapshot
 * @property {string} exchangeId
 * @property {string} serviceAccountId
 * @property {EntitySnapshot | null} exchange `null` when the service can't read it
 *   (not shared with the service, or gone).
 * @property {AuditedEntity} roster
 * @property {RosterSlotRow[]} rosterSlots Every trusted roster line, bound or
 *   not, sorted by slot id.
 * @property {Record<string, string>} rosterSlotIds Slot id → the roster item
 *   id its line lives at (or would be created at), for every live slot on
 *   the Exchange List and every slot the roster has a line for.
 * @property {Binding[]} bindings
 * @property {Record<string, SharedList | null>} sharedLists Keyed by list id:
 *   every shared list a roster line names or owes a revoke on (live slot or
 *   not); `null` when the service can't read it. A list that wasn't read has no key. Only the
 *   rules and the role log are kept: the service reads participants, never
 *   items (ADR 0002 never-do #2).
 * @property {Record<string, ClaimsEntity>} claims Keyed by Wishlist id:
 *   every Wishlist a roster line brings or owes a revoke on (`Unshared:`),
 *   live slot or not. A Wishlist whose Claims wasn't read has no key, and
 *   the planner then plans nothing on it and writes off no debt it might
 *   owe there. The audit logs are read only on a full reconcile.
 * @property {Record<string, DerivedEntity>} inboxes Keyed by account id.
 * @property {Record<string, OtherExchange | null>} [otherExchanges] The
 *   other Exchanges claims in these Claims entities were made in (S8, GH
 *   #136), keyed by Exchange id: only their occasion date and time zone, so
 *   `visibleTo` can say which rows are given. `null`: the service can't
 *   read it, or it isn't an Exchange. Read on a full reconcile only.
 */

/**
 * What the service keeps of another Exchange: when its occasion is. Never
 * its name, its people or anything else on it.
 *
 * @typedef {object} OtherExchange
 * @property {string | null} date `YYYY-MM-DD`, or `null` for none.
 * @property {string | null} timeZone Its Organizer's `Time zone:`, if set.
 */

/**
 * At most this many other Exchanges are read per Claims(W) per run. Any
 * giver can write any `Exchange:` line on their own row, so the reads are
 * bounded (see `otherExchangeIds` for which win).
 */
export const OTHER_EXCHANGES_PER_CLAIMS = 8;

/** @param {string} a @param {string} b */
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** @param {unknown} err */
function unreadable(err) {
	if (
		err instanceof GatewayError &&
		(err.code === 'forbidden' || err.code === 'notFound')
	)
		return null;
	throw err;
}

/**
 * The other Exchanges worth reading for an audited Claims(W): the ones its
 * **live** rows (count above 0) say they were made in, at most
 * `OTHER_EXCHANGES_PER_CLAIMS` per Claims. Pure.
 *
 * Only live rows count: a retracted row can't make an item look taken, so
 * it needs no date, and old or forged ids on retracted rows use up nothing.
 * The slots are shared out **per author, round-robin**, each author's most
 * recent Exchanges first (by when the log created their row): a giver
 * flooding their own rows with made-up `Exchange:` lines gets one slot a
 * round like everyone else, so they can't crowd out another giver's real
 * Exchange, and a list kept for years keeps reading its newest Exchanges.
 * Authors take turns in order of their most recent live row. A row the
 * log can't attribute is left out (it is never repaired or named either).
 *
 * @param {Record<string, ClaimsEntity>} claims
 * @param {string} exchangeId This reconcile's own Exchange: never "other".
 * @returns {string[]} Sorted, distinct.
 */
export function otherExchangeIds(claims, exchangeId) {
	const out = new Set();
	for (const c of Object.values(claims)) {
		if (!c.audited || !c.entity) continue;
		/** Row id → its first create's author and position in the log. */
		/** @type {Map<string, { author: string, seq: number }>} */
		const created = new Map();
		for (const e of c.audit) {
			if (e.status !== 'succeeded' || e.name !== 'createListItem') continue;
			const id = /** @type {any} */ (e.args)?.item?.id;
			if (typeof id !== 'string' || created.has(id)) continue;
			if (e.accountId) created.set(id, { author: e.accountId, seq: e.seq });
		}
		/** Author → their live rows' Exchanges, newest row first. */
		/** @type {Map<string, { ex: string, seq: number }[]>} */
		const byAuthor = new Map();
		for (const item of c.entity.items) {
			const made = created.get(item.id);
			if (!made || !(Number(item.value?.value) > 0)) continue;
			const ex = parseClaimRecord(item.description).exchangeId;
			if (!ex || ex === exchangeId) continue;
			const list = byAuthor.get(made.author) ?? [];
			list.push({ ex, seq: made.seq });
			byAuthor.set(made.author, list);
		}
		const queues = [...byAuthor.values()]
			.map((rows) => rows.sort((a, b) => b.seq - a.seq))
			.sort((a, b) => b[0].seq - a[0].seq);
		/** @type {Set<string>} */
		const picked = new Set();
		while (picked.size < OTHER_EXCHANGES_PER_CLAIMS && queues.some((q) => q.length)) {
			for (const q of queues) {
				if (picked.size >= OTHER_EXCHANGES_PER_CLAIMS) break;
				// This author's newest Exchange not picked yet.
				while (q.length && picked.has(q[0].ex)) q.shift();
				const next = q.shift();
				if (next) picked.add(next.ex);
			}
		}
		for (const ex of picked) out.add(ex);
	}
	return [...out].sort(byId);
}

/**
 * The roster's trusted lines. Only an item at its slot's derived id (under
 * any key version) counts, so a line can't be planted under another name;
 * the roster itself is trusted only when the service owns it (`findOwned`).
 *
 * @param {EntitySnapshot | null} roster
 * @param {Record<string, string[]>} candidates Slot id → its roster item id
 *   under every key version.
 * @returns {RosterSlotRow[]}
 */
export function parseRoster(roster, candidates) {
	if (!roster) return [];
	/** @type {RosterSlotRow[]} */
	const rows = [];
	for (const item of roster.items) {
		if (!candidates[item.name]?.includes(item.id)) continue;
		rows.push({
			slotId: item.name,
			itemId: item.id,
			description: item.description,
			...parseRosterSlot(item.description)
		});
	}
	return rows.sort((a, b) => byId(a.slotId, b.slotId));
}

/**
 * The bound slots among the roster's lines.
 *
 * @param {RosterSlotRow[]} rows
 * @returns {Binding[]}
 */
export function bindingsOf(rows) {
	return rows
		.filter((r) => r.accountId)
		.map(({ slotId, accountId, wishlistId, lensId }) => ({
			slotId,
			accountId,
			wishlistId,
			lensId
		}));
}

/**
 * @param {import('../djibb/gateway.js').DjibbGateway} gateway
 * @param {string[]} candidates Current version first.
 * @returns {Promise<DerivedEntity>}
 */
async function findOwned(gateway, candidates) {
	for (const id of candidates) {
		const entity = await gateway.readEntity(id);
		if (entity && ownerOf(entity.rules) === gateway.accountId) {
			return { id, olderIds: candidates.filter((c) => c !== id), entity };
		}
	}
	return { id: candidates[0], olderIds: candidates.slice(1), entity: null };
}

/**
 * @param {import('../djibb/gateway.js').DjibbGateway} gateway
 * @param {string[]} candidates
 * @returns {Promise<AuditedEntity>}
 */
async function findOwnedWithAudit(gateway, candidates) {
	const found = await findOwned(gateway, candidates);
	// The whole log, every time: no cursor in v1 (ADR 0006 §Audit logs).
	const audit = found.entity ? await gateway.readAudit(found.id) : [];
	return { ...found, audit };
}

/**
 * The page budget for one Claims(W) log (200 entries a page): 10 pages,
 * 2,000 entries. ADR 0006 expects tens of rows per Wishlist per year, so a
 * real log stays far below it for decades. The budget bounds what one read
 * costs (about 11 subrequests), keeping a reconcile over a few Wishlists
 * inside Workers' subrequest limit. It does **not** bound the attack: a
 * giver can push ~2,000 mutations once, and since the log never shrinks,
 * integrity, "mine" and names stay off for that W from then on (an ALERT is
 * logged every reconcile). That's a known v1 limit (bad faith inside one's
 * own Exchange, like a sock puppet); the checkpointed cursor (GH #199) is
 * required before X.
 */
export const CLAIMS_AUDIT_PAGES = 10;

/**
 * Claims(W) at its derived id (any key version), owned by the service or
 * read as missing, with its whole audit log when `audit` (the one read of
 * it per run: the integrity rules, "mine" and named claims all share it).
 *
 * A log past `maxPages` pages fails soft: it is logged, and the Claims
 * reads as not audited, so this run plans no repair on it and tells nobody
 * "mine" or names there; everything else in the reconcile goes on.
 *
 * @param {import('../djibb/gateway.js').DjibbGateway} gateway
 * @param {import('../ids.js').Ids} ids
 * @param {string} wishlistId
 * @param {{ audit: boolean, maxPages?: number, exchangeId?: string }} opts
 *   `exchangeId`: the Exchange this read is for, named in an ALERT.
 * @returns {Promise<ClaimsEntity>}
 */
export async function loadClaims(
	gateway,
	ids,
	wishlistId,
	{ audit, maxPages = CLAIMS_AUDIT_PAGES, exchangeId }
) {
	const candidates = await ids.acrossVersions('claims', wishlistId);
	const found = await findOwned(gateway, candidates);
	/** @type {AuditEntry[]} */
	let log = [];
	let audited = false;
	if (audit && found.entity) {
		try {
			log = await gateway.readAudit(found.id, { maxPages });
			audited = true;
		} catch (err) {
			if (!(err instanceof GatewayError && err.code === 'tooLong')) throw err;
			// An ALERT, not a shrug: the log never shrinks, so integrity,
			// "mine" and names stay off for this W until a cursor (GH #199).
			console.error('hush: ALERT claims-audit-over-budget', {
				claimsId: found.id,
				wishlistId,
				exchangeId: exchangeId ?? null,
				maxPages,
				maxEntries: maxPages * 200,
				effect: 'no repair, mine or names for this Claims until the log is read with a cursor'
			});
		}
	}
	return {
		...found,
		audit: log,
		audited,
		sections: {
			claims: await ids.section(found.id, 'claims'),
			suggestions: await ids.section(found.id, 'suggestions')
		}
	};
}

/**
 * Read everything a reconcile of one Exchange needs: the Exchange List,
 * its roster, the Claims entity of every linked Wishlist and the inbox of
 * every bound account, with the audit logs of the service-owned ones.
 *
 * @param {import('../djibb/gateway.js').DjibbGateway} gateway
 * @param {string} exchangeId
 * @param {import('../ids.js').Ids} ids
 * @param {{
 *   parseBindings?: (roster: EntitySnapshot | null) => Binding[],
 *   hidden?: boolean,
 *   shared?: boolean,
 *   claims?: boolean,
 *   claimsAuditPages?: number
 * }} [opts]
 *   `claimsAuditPages`: the page budget per Claims(W) log
 *   (`CLAIMS_AUDIT_PAGES` by default).
 *   `parseBindings` overrides the bindings read from the roster (tests of
 *   the hidden side). `hidden: false` skips Claims, inboxes and every audit log, for the
 *   join and link calls, which need only the Exchange and its roster.
 *   `shared` reads the shared lists' rules (default: when `hidden` isn't
 *   `false`); the join preview, reachable without signing in, never does.
 *   `claims` reads the Claims entities without their audit logs (default:
 *   when `hidden` isn't `false`, with the logs), for the join and share
 *   calls, whose reconcile grants and removes Claims roles at once.
 * @returns {Promise<Snapshot>}
 */
export async function loadSnapshot(gateway, exchangeId, ids, opts = {}) {
	const exchange = await gateway.readEntity(exchangeId);
	const rosterIds = await ids.acrossVersions('roster', exchangeId);
	// The join and link calls read no audit logs: only a full reconcile
	// needs them, and the join preview is reachable without signing in.
	const roster =
		opts.hidden === false
			? { ...(await findOwned(gateway, rosterIds)), audit: [] }
			: await findOwnedWithAudit(gateway, rosterIds);

	const slots = new Set([
		...(exchange?.items.map((i) => i.id) ?? []),
		...(roster.entity?.items.map((i) => i.name) ?? [])
	]);
	/** @type {Record<string, string[]>} */
	const candidates = {};
	for (const slot of slots) {
		candidates[slot] = await ids.acrossVersions('rosterSlot', exchangeId, slot);
	}
	const rosterSlots = parseRoster(roster.entity, candidates);
	/** @type {Record<string, string>} */
	const rosterSlotIds = {};
	for (const [slot, versions] of Object.entries(candidates)) {
		rosterSlotIds[slot] =
			rosterSlots.find((r) => r.slotId === slot)?.itemId ?? versions[0];
	}
	const bindings = opts.parseBindings
		? opts.parseBindings(roster.entity)
		: bindingsOf(rosterSlots);

	/** @type {Record<string, SharedList | null>} */
	const sharedLists = {};
	if (opts.shared ?? opts.hidden !== false) {
		const lists = new Set(
			rosterSlots
				.flatMap((r) => [r.lensId ?? r.wishlistId, ...r.unshared])
				.filter((id) => typeof id === 'string')
		);
		for (const id of [...lists].sort(byId)) {
			// A list the service can't read (not yet made admin, deleted, a
			// 403) plans nothing; it never stops the rest of the reconcile.
			const entity = await gateway.readEntity(id).catch(unreadable);
			if (!entity) {
				sharedLists[id] = null;
				continue;
			}
			// The log is readable by `admin` and `owner` only, which is also
			// when the service can revoke at all.
			const admin =
				entity.rules.authorized_accounts[gateway.accountId]?.role === 'admin';
			const audit = admin
				? ((await gateway.readAudit(id).catch(unreadable)) ?? [])
				: [];
			sharedLists[id] = {
				rules: entity.rules,
				roleLog: roleLogOf(audit),
				workspaceId: entity.workspaceId ?? null
			};
		}
	}

	/** @type {Record<string, ClaimsEntity>} */
	const claims = {};
	if (opts.claims ?? opts.hidden !== false) {
		// Every Wishlist a line brings, and every one it owes a revoke on (a
		// tombstone; in v1 a shared list is its Wishlist, until lenses).
		const wishlists = [
			...new Set([
				...rosterSlots.flatMap((r) => [r.wishlistId, ...r.unshared]),
				...bindings.map((b) => b.wishlistId)
			])
		]
			.filter((id) => typeof id === 'string')
			.sort(byId);
		for (const w of wishlists) {
			claims[w] = await loadClaims(gateway, ids, w, {
				audit: opts.hidden !== false,
				maxPages: opts.claimsAuditPages,
				exchangeId
			});
		}
	}

	// The other Exchanges these claims were made in (S8): only their date
	// and zone, so last year's gifts read as given here.
	/** @type {Record<string, OtherExchange | null>} */
	const otherExchanges = {};
	if (opts.hidden !== false) {
		for (const id of otherExchangeIds(claims, exchangeId)) {
			// Optional reads: any failure (transport, 5xx, a rate limit)
			// leaves that Exchange unknown, so its claims stay claimed, and
			// never stops the reconcile.
			/** @type {EntitySnapshot | null} */
			let entity = null;
			try {
				entity = await gateway.readEntity(id);
			} catch (err) {
				const e = /** @type {any} */ (err);
				console.warn('hush: another Exchange unreadable; its claims stay claimed', {
					exchangeId,
					error: String(e?.code ?? e?.name ?? 'error')
				});
			}
			if (!entity || !isExchangeDescription(entity.description)) {
				otherExchanges[id] = null;
				continue;
			}
			const { date, timeZone } = parseExchangeSettings(entity.description);
			otherExchanges[id] = { date, timeZone };
		}
	}

	/** @type {Record<string, DerivedEntity>} */
	const inboxes = {};
	if (opts.hidden !== false) {
		const accounts = [
			...new Set(bindings.flatMap((b) => (b.accountId ? [b.accountId] : [])))
		];
		for (const a of accounts) {
			inboxes[a] = await findOwned(
				gateway,
				await ids.acrossVersions('inbox', a)
			);
		}
	}

	return {
		exchangeId,
		serviceAccountId: gateway.accountId,
		exchange,
		roster,
		rosterSlots,
		rosterSlotIds,
		bindings,
		sharedLists,
		claims,
		inboxes,
		otherExchanges
	};
}
