// @ts-check
/**
 * The `DjibbGateway` port: the only way the Hush service touches djibb
 * (issue #130, design review 2026-12-05). Two adapters implement it:
 * `http.js` (real djibb, the service's Bearer token) and `memory.js` (an
 * in-memory fake that enforces the djibb behaviour the executor relies on).
 *
 * This module holds what both adapters share: the types, the error model,
 * the never-do allowlist of mutators, and `createOwned`'s owner check, so
 * the two adapters cannot drift on the parts that matter.
 */

import { PushRefusedError } from '@djibb/client/oneshot';

export { PushRefusedError };

/** The service's account (Hush ADR 0002). Never the operator `a/djibb`. */
export { SERVICE_ACCOUNT_ID } from '../../serviceAccount.js';

/** @typedef {import('@djibb/protocol/auth/rules').AuthorizationRules} AuthorizationRules */
/** @typedef {import('@djibb/protocol/auth/rules').AuthorizationRole} AuthorizationRole */
/** @typedef {import('@djibb/protocol/list').Quantity} Quantity */

/**
 * @typedef {object} GroupRow
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} parentId
 * @property {string[]} childIds
 */

/**
 * @typedef {object} ItemRow
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} parentId
 * @property {string | null} referencesEntityId
 * @property {Quantity} value
 */

/**
 * One entity as the service can read it: rules, groups and live items.
 * `rules` is exactly what djibb returned.
 *
 * @typedef {object} EntitySnapshot
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {AuthorizationRules} rules
 * @property {string | null} [workspaceId] The Workspace it is filed under:
 *   its members hold roles on it that aren't in `rules` (djibb resolves
 *   explicit, then Workspace membership, then the floor).
 * @property {string[]} childIds
 * @property {GroupRow[]} groups
 * @property {ItemRow[]} items
 */

/**
 * One row of an entity's mutation log, oldest first. `accountId` is the
 * authenticated author (GH #111). Never returned to a caller (never-do #6).
 *
 * @typedef {object} AuditEntry
 * @property {number} seq
 * @property {string | null} accountId
 * @property {string | null} credentialId
 * @property {string} name
 * @property {string} status
 * @property {Record<string, unknown> | null} args
 * @property {number | null} timeServer When djibb logged it, in epoch
 *   **milliseconds** (djibb's own API sends seconds; the HTTP adapter
 *   converts).
 */

/**
 * A mutation body, without the envelope (`accountId`, `timestamp_client`),
 * which the adapter adds.
 *
 * @typedef {object} Mutation
 * @property {AllowedMutator} name
 * @property {Record<string, unknown>} args
 */

/**
 * What a new service-owned entity starts with. Sections are created in the
 * same `initList`, because a ListGroup can't be added to an existing List
 * (GH #97); their ids are derived so a repeat create converges.
 *
 * @typedef {object} CreateInit
 * @property {string} name
 * @property {string} [description] Names the entity's source (ADR 0006
 *   §Every entity names its source), e.g. `Hush claims for: l/…`.
 * @property {{ id: string, name: string }[]} [sections]
 */

/**
 * @typedef {object} DjibbGateway
 * @property {string} accountId The account this gateway acts as.
 * @property {(id: string) => Promise<EntitySnapshot | null>} readEntity
 *   `null` when the entity doesn't exist *or* this account can't read it
 *   (djibb answers both the same way).
 * @property {(id: string, opts?: { maxPages?: number }) => Promise<AuditEntry[]>} readAudit
 *   The whole log, oldest first; pagination is handled inside. Owner/admin
 *   only. With `maxPages`, a log longer than that many pages throws
 *   `GatewayError('tooLong')` after reading them, so a hostile or runaway
 *   log costs a bounded number of subrequests.
 * @property {(id: string) => Promise<AuditEntry[]>} readRecentAudit The
 *   newest page of the log alone, **newest first**: one subrequest. For a
 *   last check of what changed since a full read.
 * @property {(id: string, mutations: Mutation[]) => Promise<void>} apply One
 *   push from one fresh client, mutationIDs 1..n. Throws `PushRefusedError`
 *   when djibb skip-and-acks any of them.
 * @property {(token: string) => Promise<string | null>} whoIs The account a
 *   caller's token belongs to, or `null` when it is not a valid token. The
 *   token is used for this one call and not kept.
 * @property {(token: string, accountId: string, id: string) => Promise<CallerView | null>} callerView
 *   The owner proof (Hush ADR 0003): what `accountId` sees of `id` in one
 *   read made with the caller's own `token`: their role, the owner and the
 *   description. `accountId` is what `whoIs` said for the same token.
 *   `null` when the caller can't read it at all (gone, or below the read
 *   floor). The token is used for this one read and not kept.
 * @property {(id: string, init: CreateInit, opts?: { olderIds?: string[] }) => Promise<EntitySnapshot>} createOwned
 *   `initList`, then the owner check. With `olderIds` (the same derived id
 *   under older key versions) an existing entity the service owns there is
 *   returned instead. Throws `OwnerCheckError` when the entity at `id` isn't
 *   owned by this account.
 */

/**
 * The mutators the service may send at all. Anything else is refused before
 * it leaves the process: no invitations (never-do #5), no ownership moves,
 * no workspace filing (never-do #4), no claim-entity flows, and no
 * whole-set `setListAuthRules` (roles change one member at a time, with an
 * `expectedRole` precondition, so a human's edit to anyone else can never
 * be overwritten).
 */
export const ALLOWED_MUTATORS = /** @type {const} */ ([
	'initList',
	'changeMemberRole',
	'removeMember',
	'createListItem',
	'setItemFields',
	'setItemQuantity',
	'archiveListItem',
	// Only Claims(W)'s own `Giftee:` record (GH #204); guarded below.
	'setDescription'
]);

/** @typedef {(typeof ALLOWED_MUTATORS)[number]} AllowedMutator */

/**
 * A gateway call that failed for a reason other than a push refusal.
 */
export class GatewayError extends Error {
	/**
	 * @param {'notFound' | 'forbidden' | 'unauthenticated' | 'refusedLocally' | 'transport' | 'tooLong'} code
	 *   `tooLong`: an audit log past the caller's page budget.
	 * @param {string} message
	 * @param {{ status?: number, cause?: unknown }} [extra]
	 */
	constructor(code, message, extra = {}) {
		super(message, { cause: extra.cause });
		this.name = 'GatewayError';
		this.code = code;
		this.status = extra.status;
	}
}

/**
 * The entity at a derived id is not owned by the service. Raised after
 * every create; the service must never write into it (ADR 0006). This is an
 * alert, not a retry: either the key leaked or someone guessed an id.
 */
export class OwnerCheckError extends Error {
	/**
	 * @param {string} entityId
	 * @param {string | null} owner `null` when the service can't read it at all.
	 * @param {unknown} [cause] The refusal of the `initList`, if any.
	 */
	constructor(entityId, owner, cause) {
		super(
			`owner check failed for ${entityId}: owner is ${owner ?? 'unreadable to the service'}`,
			{ cause }
		);
		this.name = 'OwnerCheckError';
		this.entityId = entityId;
		this.owner = owner;
	}
}

/**
 * Refuse a mutation the service must never send. Shared by both adapters
 * so the fake can't be laxer than the real thing.
 *
 * @param {Mutation} m
 */
export function assertAllowedMutation(m) {
	if (!ALLOWED_MUTATORS.includes(/** @type {AllowedMutator} */ (m.name))) {
		throw new GatewayError(
			'refusedLocally',
			`the Hush service never sends ${m.name}`
		);
	}
	if (m.name === 'initList') {
		const a = m.args;
		if (a.workspaceId !== null) {
			throw new GatewayError(
				'refusedLocally',
				'service entities are never filed under a Workspace'
			);
		}
		if (a.slot != null || a.defaultRole != null) {
			throw new GatewayError(
				'refusedLocally',
				'the service holds no operator privilege'
			);
		}
	}
	if (m.name === 'changeMemberRole') {
		// Never-do #3: an admin can replace the owner (GH #127).
		if (m.args.role === 'admin' || m.args.role === 'owner') {
			throw new GatewayError(
				'refusedLocally',
				`the service never grants ${m.args.role}`
			);
		}
	}
	if (m.name === 'setDescription') {
		// The service writes one description: a Claims header, by
		// compare-and-set. Never a person's list's.
		const d = m.args.description;
		if (
			typeof d !== 'string' ||
			!/^Hush claims for: l\//.test(d) ||
			typeof (/** @type {any} */ (m.args.expected)?.description) !== 'string'
		) {
			throw new GatewayError(
				'refusedLocally',
				'the service only writes a Claims header, with expected'
			);
		}
	}
	if (m.name === 'changeMemberRole' || m.name === 'removeMember') {
		// Every role write carries its precondition (#164).
		if (m.args.expectedRole === undefined) {
			throw new GatewayError(
				'refusedLocally',
				`${m.name} without expectedRole could overwrite a concurrent change`
			);
		}
	}
}

/**
 * The owner of a rule set, or `null` for an ownerless entity.
 *
 * @param {AuthorizationRules} rules
 * @returns {string | null}
 */
export function ownerOf(rules) {
	for (const [accountId, { role }] of Object.entries(
		rules.authorized_accounts
	)) {
		if (role === 'owner') return accountId;
	}
	return null;
}

/**
 * A list as its would-be linker reads it, for the owner proof. Never its
 * items.
 *
 * @typedef {object} CallerView
 * @property {import('@djibb/protocol/auth/rules').AccountRole | null} role
 *   The caller's own explicit role.
 * @property {string | null} ownerId
 * @property {string} description
 * @property {string | null} [workspaceId] The Workspace it's filed under.
 */

/**
 * The owner proof's answer from a read's entity, for both adapters.
 *
 * @param {EntitySnapshot | null} entity
 * @param {string} accountId
 * @returns {CallerView | null}
 */
export function callerViewOf(entity, accountId) {
	if (!entity) return null;
	return {
		role: memberRole(entity.rules, accountId),
		ownerId: ownerOf(entity.rules),
		description: entity.description,
		workspaceId: entity.workspaceId ?? null
	};
}

/**
 * An account's own role in a rule set, or `null`. Only an explicit member
 * row counts: a `default_role` grants nobody edit access to prove.
 *
 * @param {AuthorizationRules | null | undefined} rules
 * @param {string} accountId
 * @returns {import('@djibb/protocol/auth/rules').AccountRole | null}
 */
export function memberRole(rules, accountId) {
	return /** @type {any} */ (rules?.authorized_accounts[accountId]?.role) ?? null;
}

/**
 * The `initList` mutation for a new service-owned entity: no Workspace, no
 * operator fields, sections at their derived ids.
 *
 * @param {string} id
 * @param {CreateInit} init
 * @param {Date} [now]
 * @returns {Mutation}
 */
export function initListMutation(id, init, now = new Date()) {
	const ts = now.toISOString();
	const sections = init.sections ?? [];
	return {
		name: 'initList',
		args: {
			listId: id,
			workspaceId: null,
			name: init.name,
			description: init.description ?? '',
			childElementRefs: sections.map((s) => s.id),
			groups: sections.map((s) => ({
				id: s.id,
				type: 'group',
				name: s.name,
				description: '',
				parent_element_ref: id,
				child_element_refs: [],
				time_created: ts,
				time_updated: ts,
				time_deleted: null,
				version: 0
			}))
		}
	};
}

/**
 * `createOwned` for any gateway, written once over `readEntity` + `apply`.
 *
 * 1. An entity the service already owns at an older key version's id wins.
 * 2. Otherwise `initList` at `id`. A repeat is a no-op on djibb's side; a
 *    refusal (someone else's entity is there) is not an error yet, because
 *    the owner check is what decides.
 * 3. Read the rules back and refuse unless the service is `owner`.
 *
 * An older-version id held by someone else is skipped, not raised: the
 * service never created it, so it isn't the service's entity.
 *
 * @param {Pick<DjibbGateway, 'accountId' | 'readEntity' | 'apply'>} gateway
 * @param {string} id
 * @param {CreateInit} init
 * @param {{ olderIds?: string[] }} [opts]
 * @returns {Promise<EntitySnapshot>}
 */
export async function createOwnedVia(
	gateway,
	id,
	init,
	{ olderIds = [] } = {}
) {
	for (const older of olderIds) {
		if (older === id) continue;
		const existing = await gateway.readEntity(older);
		if (existing && ownerOf(existing.rules) === gateway.accountId)
			return existing;
	}

	/** @type {unknown} */
	let refusal;
	try {
		await gateway.apply(id, [initListMutation(id, init)]);
	} catch (err) {
		if (!(err instanceof PushRefusedError)) throw err;
		refusal = err;
	}

	const entity = await gateway.readEntity(id);
	const owner = entity ? ownerOf(entity.rules) : null;
	if (!entity || owner !== gateway.accountId) {
		throw new OwnerCheckError(id, owner, refusal);
	}
	return entity;
}

/**
 * Turn a pull's `put` ops into an `EntitySnapshot`, or `null` when the
 * entity row isn't among them (unreadable: below the view floor).
 *
 * @param {string} id
 * @param {{ key: string, value: Record<string, any> }[]} puts
 * @returns {EntitySnapshot | null}
 */
export function snapshotFromPuts(id, puts) {
	const entity = puts.find((p) => p.key === id)?.value;
	if (!entity) return null;
	/** @type {GroupRow[]} */
	const groups = [];
	/** @type {ItemRow[]} */
	const items = [];
	for (const { value: v } of puts) {
		if (v.time_deleted) continue;
		if (v.type === 'group') {
			groups.push({
				id: v.id,
				name: v.name,
				description: v.description ?? '',
				parentId: v.parent_element_ref,
				childIds: v.child_element_refs ?? []
			});
		} else if (v.type === 'item') {
			items.push({
				id: v.id,
				name: v.name,
				description: v.description ?? '',
				parentId: v.parent_element_ref,
				referencesEntityId: v.references_entity_id ?? null,
				value: v.value
			});
		}
	}
	return {
		id,
		name: entity.name,
		description: entity.description ?? '',
		rules: entity.authorization_rules,
		workspaceId:
			typeof entity.workspace_id === 'string' ? entity.workspace_id : null,
		childIds: entity.child_element_refs ?? [],
		groups,
		items
	};
}

/**
 * A quantity with its keys in djibb's canonical order, the order a pull
 * returns (`QuantitySchema`'s: `max_value`, `min_value`, `target_value`,
 * `unit`, `value`). djibb's `expected` checks compare the *stored* JSON
 * string. djibb's arg parsing already stores mutator-written quantities in
 * this order (checked against local djibb); the service sends them this way
 * too, so nothing depends on that parsing.
 *
 * @param {Quantity} q
 * @returns {Quantity}
 */
export function canonicalQuantity(q) {
	/** @type {Record<string, unknown>} */
	const out = {};
	if (q.max_value !== undefined) out.max_value = q.max_value;
	if (q.min_value !== undefined) out.min_value = q.min_value;
	out.target_value = q.target_value;
	out.unit = q.unit;
	out.value = q.value;
	return /** @type {Quantity} */ (out);
}

/**
 * Do two quantities say the same thing, whatever their key order?
 *
 * @param {Quantity} a
 * @param {Quantity} b
 */
export function sameQuantity(a, b) {
	return (
		JSON.stringify(canonicalQuantity(a)) ===
		JSON.stringify(canonicalQuantity(b))
	);
}
