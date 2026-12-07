// @ts-check
/**
 * An in-memory djibb for the service's pure tests: one shared world, and a
 * `DjibbGateway` per acting account over it.
 *
 * It is a fake, not a mock: it enforces the djibb behaviour the executor
 * relies on, with the same answers the real server gives.
 *
 * - The first creator of an id becomes its `owner`; a repeat `initList` is
 *   a no-op for a role that may edit, and an `auth` refusal for one that
 *   may not (createElement's idempotency guard, then the role gate).
 * - A push to an id that doesn't exist must start with `initList` (404
 *   otherwise, as `/list/push` answers).
 * - `changeMemberRole` / `removeMember` change one member, with djibb
 *   #164's `expectedRole` precondition: on a mismatch they return `stale`
 *   and write nothing. An admin can't touch an owner, and the last owner
 *   can't be removed or demoted: permanent refusals with reason codes.
 * - `createListItem` is idempotent on the item id (`INSERT OR IGNORE`).
 * - Role gates are djibb's own sets (`EDIT_ROLES`, `CHECK_ROLES`, …), and
 *   reads follow the view floor: below it, an entity reads as absent.
 * - Every mutation is skipped-or-applied and acked; the rest of the push
 *   still runs.
 * - **What a push reports** is what djibb's opt-in refusal report carries,
 *   checked against local djibb: a role denial (`auth`), and the member
 *   mutators' permanent refusals with reason codes (#164). A CAS miss
 *   (`stale`), a missing target (`gone`) and a mutator that throws (a
 *   missing parent) all come back as a plain success. The
 *   fake records them in `outcomes` so tests can still see them; the
 *   executor must not depend on them, and verifies by reading back.
 *
 * Everything else (versions, cookies, catalogs, invitations) is left out.
 */

import {
	APPEND_ROLES,
	CHECK_ROLES,
	EDIT_ROLES,
	OWNER_ROLES
} from '@djibb/protocol/list/mutators/_shared';
import { TEXT_LIMITS } from '@djibb/protocol/list';
import {
	GatewayError,
	PushRefusedError,
	assertAllowedMutation,
	canonicalQuantity,
	createOwnedVia,
	callerViewOf,
	initListMutation
} from './gateway.js';

/** @param {import('./gateway.js').AuthorizationRules} rules */
const ownerCount = (rules) =>
	Object.values(rules.authorized_accounts).filter((r) => r.role === 'owner')
		.length;

/** Roles at or above djibb's view floor (`canRead`, ADR 0021). */
const READ_ROLES = [
	'owner',
	'admin',
	'editor',
	'checker',
	'viewer',
	'ownerless'
];

/**
 * What one mutation did. `applied`, `stale` and `gone` are a mutator that
 * ran (the last two writing nothing); `auth` is the role gate; `invalid` is
 * a mutator that threw (a missing parent). A `Refusal` is a permanent
 * refusal with djibb's reason code (`owner_protected`, `last_owner`,
 * `single_owner`, `corrupt_rules`), which djibb *does* report in the
 * `/push` refusals. A write whose text is over `TEXT_LIMITS` fails djibb's
 * args parsing and is refused as `skipped`, also reported. Only `applied` is logged as `succeeded` (#163).
 *
 * @typedef {{ status: 'auth' | 'precondition' | 'skipped', reason: string }} Refusal
 * @typedef {'applied' | 'auth' | 'stale' | 'gone' | 'invalid' | Refusal} MutationOutcome
 */

/**
 * The first written `name`/`description` over djibb's `TEXT_LIMITS`, as an
 * arg path, or `null`. Only the written values are capped: `expected`
 * stays uncapped, as in djibb.
 *
 * @param {import('./gateway.js').Mutation} m
 * @returns {string | null}
 */
function overTextLimit(m) {
	const a = /** @type {Record<string, any>} */ (m.args);
	/** @type {[string, unknown, number][]} */
	const checks = [];
	if (m.name === 'initList') {
		checks.push(['name', a.name, TEXT_LIMITS.list.name]);
		checks.push(['description', a.description, TEXT_LIMITS.list.description]);
		(a.groups ?? []).forEach(
			(/** @type {any} */ g, /** @type {number} */ i) => {
				checks.push([`groups.${i}.name`, g.name, TEXT_LIMITS.group.name]);
				checks.push([
					`groups.${i}.description`,
					g.description,
					TEXT_LIMITS.group.description
				]);
			}
		);
	} else if (m.name === 'createListItem') {
		checks.push(['item.name', a.item?.name, TEXT_LIMITS.item.name]);
		checks.push([
			'item.description',
			a.item?.description,
			TEXT_LIMITS.item.description
		]);
	} else if (m.name === 'setItemFields') {
		checks.push(['fields.name', a.fields?.name, TEXT_LIMITS.item.name]);
		checks.push([
			'fields.description',
			a.fields?.description,
			TEXT_LIMITS.item.description
		]);
	}
	for (const [path, value, limit] of checks) {
		if (typeof value === 'string' && value.length > limit) return path;
	}
	return null;
}

/**
 * @param {'auth' | 'precondition' | 'skipped'} status
 * @param {string} reason
 * @returns {Refusal}
 */
const refuse = (status, reason) => ({ status, reason });

/**
 * @typedef {object} MemoryElement
 * @property {'group' | 'item'} type
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} parentId
 * @property {string[]} childIds
 * @property {string | null} referencesEntityId
 * @property {import('./gateway.js').Quantity} value
 * @property {boolean} archived
 */

/**
 * @typedef {object} MemoryEntity
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {import('./gateway.js').AuthorizationRules} rules
 * @property {string | null} [workspaceId] Set directly by a test; nothing
 *   here files an entity (Workspace roles aren't modelled).
 * @property {string[]} childIds
 * @property {Map<string, MemoryElement>} elements
 * @property {import('./gateway.js').AuditEntry[]} audit
 */

/**
 * @param {object} [opts]
 * @param {Record<string, string>} [opts.tokens] Bearer token → account id, for `whoIs`.
 * @param {number} [opts.auditPage] Audit entries per page (djibb: 200), for
 *   `readAudit`'s page budget and `readRecentAudit`.
 */
export function createMemoryDjibb({ tokens = {}, auditPage = 200 } = {}) {
	/** @type {Map<string, MemoryEntity>} */
	const entities = new Map();
	let seq = 0;
	/** @type {Array<() => void>} */
	const interleaved = [];
	/** Every push, in order, for assertions. */
	/** @type {{ accountId: string, id: string, names: string[] }[]} */
	const pushes = [];
	/**
	 * What each mutation did, including the outcomes djibb never reports
	 * back over HTTP (`stale`, `gone`, `invalid`).
	 *
	 * @type {{ accountId: string, id: string, name: string, outcome: MutationOutcome }[]}
	 */
	const outcomes = [];
	/** @type {Record<string, any> | undefined} */
	let lastArgs;

	/**
	 * @param {MemoryEntity} e
	 * @param {string} accountId
	 */
	const roleOf = (e, accountId) =>
		e.rules.authorized_accounts[accountId]?.role ?? e.rules.default_role;

	/**
	 * @param {string} accountId
	 * @param {string} id
	 * @param {import('./gateway.js').Mutation} m
	 * @returns {MutationOutcome}
	 */
	function run(accountId, id, m) {
		const a = /** @type {Record<string, any>} */ (m.args);
		const tooLong = overTextLimit(m);
		if (tooLong)
			return refuse(
				'skipped',
				`args parse for "${m.name}": ${tooLong} is too long`
			);
		const e = entities.get(id);

		if (m.name === 'initList') {
			if (!e) {
				/** @type {MemoryEntity} */
				const created = {
					id,
					name: a.name || 'Untitled',
					description: a.description ?? '',
					rules: {
						authorized_accounts: { [accountId]: { role: 'owner' } },
						default_role: 'restricted',
						set_by: 'user'
					},
					childIds: [...(a.childElementRefs ?? [])],
					elements: new Map(),
					audit: []
				};
				for (const g of a.groups ?? []) {
					created.elements.set(g.id, {
						type: 'group',
						id: g.id,
						name: g.name,
						description: g.description ?? '',
						parentId: g.parent_element_ref,
						childIds: [...(g.child_element_refs ?? [])],
						referencesEntityId: null,
						value: { value: 0, target_value: 0, unit: '' },
						archived: false
					});
				}
				entities.set(id, created);
				return 'applied';
			}
			// A repeat create is a no-op that still counts as applied.
			return EDIT_ROLES.includes(roleOf(e, accountId)) ? 'applied' : 'auth';
		}

		if (!e) return 'gone';
		const role = roleOf(e, accountId);

		switch (m.name) {
			// changeMemberRole / removeMember as djibb #164 runs them. `stale`
			// only for an `expectedRole` mismatch (null = not a member);
			// permanent refusals carry djibb's reason codes and are reported.
			case 'changeMemberRole': {
				if (!OWNER_ROLES.includes(role)) return 'auth';
				const rules = e.rules;
				const target =
					rules.authorized_accounts[a.targetAccountId]?.role ?? null;
				if (a.expectedRole !== undefined && target !== a.expectedRole)
					return 'stale';
				if (role !== 'owner' && (target === 'owner' || a.role === 'owner')) {
					return refuse('auth', 'owner_protected');
				}
				/** @type {import('./gateway.js').AuthorizationRules['authorized_accounts']} */
				let next;
				if (a.role === 'owner') {
					if (target === 'owner') return 'applied';
					next = {};
					for (const [aid, entry] of Object.entries(
						rules.authorized_accounts
					)) {
						next[aid] = entry.role === 'owner' ? { role: 'admin' } : entry;
					}
					next[a.targetAccountId] = { role: 'owner' };
				} else {
					if (target === 'owner' && ownerCount(rules) <= 1) {
						return refuse('precondition', 'last_owner');
					}
					if (target === a.role) return 'applied';
					next = {
						...rules.authorized_accounts,
						[a.targetAccountId]: { role: a.role }
					};
				}
				const updated = {
					...rules,
					authorized_accounts: structuredClone(next),
					set_by:
						rules.set_by === 'defaults'
							? /** @type {const} */ ('user')
							: rules.set_by
				};
				// Stored rules with two owners are corruption: a change that
				// repairs them is applied; one that leaves them corrupt is
				// `corrupt_rules`, kept apart from a client-caused
				// `single_owner`.
				if (ownerCount(updated) > 1 && ownerCount(rules) > 1) {
					return refuse('precondition', 'corrupt_rules');
				}
				if (ownerCount(updated) > 1) {
					return refuse('precondition', 'single_owner');
				}
				e.rules = updated;
				return 'applied';
			}
			case 'removeMember': {
				if (!OWNER_ROLES.includes(role)) return 'auth';
				const rules = e.rules;
				const target =
					rules.authorized_accounts[a.targetAccountId]?.role ?? null;
				if (a.expectedRole !== undefined && target !== a.expectedRole)
					return 'stale';
				// Removing a non-member (no expectedRole, or null) is a quiet
				// idempotent success; `expectedRole: <role>` on a non-member
				// was already `stale` above.
				if (target === null) return 'applied';
				if (target === 'owner' && role !== 'owner')
					return refuse('auth', 'owner_protected');
				if (target === 'owner' && ownerCount(rules) <= 1) {
					return refuse('precondition', 'last_owner');
				}
				const { [a.targetAccountId]: _gone, ...rest } =
					rules.authorized_accounts;
				e.rules = { ...rules, authorized_accounts: rest };
				return 'applied';
			}
			case 'createListItem': {
				if (!APPEND_ROLES.includes(role)) return 'auth';
				const item = a.item;
				const parent =
					item.parent_element_ref === id
						? e
						: e.elements.get(item.parent_element_ref);
				if (!parent || ('archived' in parent && parent.archived))
					return 'invalid';
				if (!e.elements.has(item.id)) {
					e.elements.set(item.id, {
						type: 'item',
						id: item.id,
						name: item.name,
						description: item.description ?? '',
						parentId: item.parent_element_ref,
						childIds: [],
						referencesEntityId: item.references_entity_id ?? null,
						value: canonicalQuantity(item.value),
						archived: false
					});
				}
				if (!parent.childIds.includes(item.id)) parent.childIds.push(item.id);
				return 'applied';
			}
			case 'setItemFields': {
				if (!EDIT_ROLES.includes(role)) return 'auth';
				const item = e.elements.get(a.id);
				if (!item || item.type !== 'item' || item.archived) return 'gone';
				// djibb's updateListItemFields: each listed `expected` key is
				// compared as JSON against the stored column; any miss writes
				// nothing.
				if (a.expected) {
					/** @type {Record<string, unknown>} */
					const stored = {
						name: item.name,
						description: item.description,
						parent_element_ref: item.parentId,
						references_entity_id: item.referencesEntityId,
						value: item.value
					};
					for (const [k, v] of Object.entries(a.expected)) {
						if (
							JSON.stringify(stored[k]) !==
							JSON.stringify(
								k === 'value' ? canonicalQuantity(/** @type {any} */ (v)) : v
							)
						)
							return 'stale';
					}
				}
				const f = a.fields;
				if (f.name !== undefined) item.name = f.name;
				if (f.description !== undefined) item.description = f.description;
				if (f.references_entity_id !== undefined)
					item.referencesEntityId = f.references_entity_id;
				if (f.value !== undefined) item.value = canonicalQuantity(f.value);
				return 'applied';
			}
			// Quantities are stored in canonical key order: djibb zod-parses
			// mutator args (quantity and expected alike) before writing or
			// comparing, which puts their keys in schema order.
			case 'setItemQuantity': {
				if (!CHECK_ROLES.includes(role)) return 'auth';
				const item = e.elements.get(a.itemId);
				if (!item || item.type !== 'item' || item.archived) return 'gone';
				if (
					a.expected !== undefined &&
					JSON.stringify(item.value) !==
						JSON.stringify(canonicalQuantity(a.expected.quantity))
				) {
					return 'stale';
				}
				item.value = canonicalQuantity(a.quantity);
				return 'applied';
			}
			case 'setDescription': {
				if (!EDIT_ROLES.includes(role)) return 'auth';
				if (
					a.expected?.description !== undefined &&
					e.description !== a.expected.description
				)
					return 'stale';
				e.description = a.description;
				return 'applied';
			}
			case 'archiveListItem': {
				if (!EDIT_ROLES.includes(role)) return 'auth';
				const item = e.elements.get(a.id);
				if (item) item.archived = true;
				return 'applied';
			}
			default:
				return 'auth';
		}
	}

	/**
	 * @param {string} accountId
	 * @returns {import('./gateway.js').DjibbGateway}
	 */
	function gateway(accountId) {
		/** The log, owner/admin only, as `/list/audit` gates it. @param {string} id */
		const auditOf = (id) => {
			const e = entities.get(id);
			if (!e)
				throw new GatewayError('notFound', `audit ${id}: 404`, {
					status: 404
				});
			if (!OWNER_ROLES.includes(roleOf(e, accountId))) {
				throw new GatewayError('forbidden', `audit ${id}: 403`, {
					status: 403
				});
			}
			return e.audit;
		};
		/** @type {import('./gateway.js').DjibbGateway} */
		const gw = {
			accountId,

			async readEntity(id) {
				const e = entities.get(id);
				if (!e || !READ_ROLES.includes(roleOf(e, accountId))) return null;
				const live = [...e.elements.values()].filter((el) => !el.archived);
				return structuredClone({
					id,
					name: e.name,
					description: e.description,
					rules: e.rules,
					workspaceId: e.workspaceId ?? null,
					childIds: e.childIds,
					groups: live
						.filter((el) => el.type === 'group')
						.map(({ id, name, description, parentId, childIds }) => ({
							id,
							name,
							description,
							parentId,
							childIds
						})),
					items: live
						.filter((el) => el.type === 'item')
						.map(
							({
								id,
								name,
								description,
								parentId,
								referencesEntityId,
								value
							}) => ({
								id,
								name,
								description,
								parentId,
								referencesEntityId,
								// A pull reorders a quantity's keys to schema
								// order (zod), whatever order it was stored in.
								value: canonicalQuantity(value)
							})
						)
				});
			},

			async readAudit(id, { maxPages = Infinity } = {}) {
				const log = auditOf(id);
				if (Math.ceil(log.length / auditPage) > maxPages) {
					throw new GatewayError(
						'tooLong',
						`audit ${id}: longer than ${maxPages} pages`
					);
				}
				return structuredClone(log);
			},

			async readRecentAudit(id) {
				return structuredClone(auditOf(id).slice(-auditPage).reverse());
			},

			async apply(id, mutations) {
				if (mutations.length === 0) return;
				mutations.forEach(assertAllowedMutation);
				interleaved.shift()?.();
				if (!entities.has(id) && mutations[0].name !== 'initList') {
					throw new GatewayError('notFound', `push ${id}: 404`, {
						status: 404
					});
				}
				pushes.push({ accountId, id, names: mutations.map((m) => m.name) });
				/** @type {import('@djibb/client/oneshot').PushRefusal[]} */
				const refusals = [];
				mutations.forEach((m, i) => {
					lastArgs = structuredClone(m.args);
					const outcome = run(accountId, id, m);
					outcomes.push({ accountId, id, name: m.name, outcome });
					entities.get(id)?.audit.push({
						seq: ++seq,
						accountId,
						credentialId: null,
						name: m.name,
						// As djibb logs it (#163): only an applied mutation
						// (idempotent no-ops included) is `succeeded`; a stale
						// or gone no-op, a refusal or a throw is `skipped`.
						status: outcome === 'applied' ? 'succeeded' : 'skipped',
						args: structuredClone(m.args),
						timeServer: Date.now()
					});
					// The opt-in refusal report carries role denials and the
					// permanent refusals with their reason codes; djibb drops
					// `stale`, `gone` and invalid writes silently.
					if (outcome === 'auth') {
						refusals.push({ mutationId: i + 1, status: 'auth' });
					} else if (typeof outcome === 'object') {
						refusals.push({ mutationId: i + 1, ...outcome });
					}
				});
				if (refusals.length) throw new PushRefusedError(refusals);
			},

			async whoIs(token) {
				return tokens[token] ?? null;
			},

			async callerView(token, callerId, id) {
				// The read is the token's own account's, whatever it claims.
				if (tokens[token] !== callerId) return null;
				return callerViewOf(await gateway(callerId).readEntity(id), callerId);
			},

			createOwned: (id, init, opts) => createOwnedVia(gw, id, init, opts)
		};
		return gw;
	}

	return {
		gateway,
		/** Raw world state, for assertions. */
		entities,
		pushes,
		outcomes,
		/** The args of the last mutation pushed, for assertions. */
		lastArgs: () => lastArgs,
		/**
		 * Run `fn` just before the next push lands, as if another writer (a
		 * human editing the same rules) got there first. Queued calls run
		 * one per push.
		 *
		 * @param {() => void} fn
		 */
		interleave(fn) {
			interleaved.push(fn);
		},
		/**
		 * Create an entity as `accountId`, the way a human or a squatter
		 * would, outside the service.
		 *
		 * @param {string} accountId
		 * @param {string} id
		 * @param {string} [name]
		 */
		plant(accountId, id, name = 'Planted') {
			return gateway(accountId).apply(id, [initListMutation(id, { name })]);
		},
		/**
		 * Set one member's role directly, as a human's own client would with
		 * `changeMemberRole` (e.g. the Organizer making the service `admin`
		 * on their Exchange List), which the service's gateway refuses to
		 * send.
		 *
		 * @param {string} id
		 * @param {string} accountId
		 * @param {import('./gateway.js').AuthorizationRole | null} role `null` removes them.
		 */
		setRole(id, accountId, role) {
			const e = entities.get(id);
			if (!e) throw new Error(`no entity ${id}`);
			const { [accountId]: _was, ...rest } = e.rules.authorized_accounts;
			e.rules = {
				...e.rules,
				authorized_accounts: role
					? { ...rest, [accountId]: { role: /** @type {any} */ (role) } }
					: rest
			};
		}
	};
}

/** @typedef {ReturnType<typeof createMemoryDjibb>} MemoryDjibb */
