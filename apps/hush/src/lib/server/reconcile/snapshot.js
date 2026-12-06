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

import { ownerOf } from '../djibb/gateway.js';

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
 * @typedef {object} Snapshot
 * @property {string} exchangeId
 * @property {string} serviceAccountId
 * @property {EntitySnapshot | null} exchange `null` when the service can't read it
 *   (not shared with the service, or gone).
 * @property {AuditedEntity} roster
 * @property {Binding[]} bindings
 * @property {Record<string, AuditedEntity>} claims Keyed by Wishlist id.
 * @property {Record<string, DerivedEntity>} inboxes Keyed by account id.
 */

/**
 * The roster's bindings. The roster's item format is decided by the slice
 * that writes bindings (join links, S4); until then nothing is bound.
 *
 * @param {EntitySnapshot | null} _roster
 * @returns {Binding[]}
 */
export function parseBindings(_roster) {
	return [];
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
 * Read everything a reconcile of one Exchange needs: the Exchange List,
 * its roster, the Claims entity of every linked Wishlist and the inbox of
 * every bound account, with the audit logs of the service-owned ones.
 *
 * @param {import('../djibb/gateway.js').DjibbGateway} gateway
 * @param {string} exchangeId
 * @param {import('../ids.js').Ids} ids
 * @param {{ parseBindings?: (roster: EntitySnapshot | null) => Binding[] }} [opts]
 *   `parseBindings` is injectable until the roster format exists (S4).
 * @returns {Promise<Snapshot>}
 */
export async function loadSnapshot(gateway, exchangeId, ids, opts = {}) {
	const bindingsOf = opts.parseBindings ?? parseBindings;
	const exchange = await gateway.readEntity(exchangeId);
	const roster = await findOwnedWithAudit(
		gateway,
		await ids.acrossVersions('roster', exchangeId)
	);
	const bindings = bindingsOf(roster.entity);

	const wishlists = [
		...new Set(bindings.flatMap((b) => (b.wishlistId ? [b.wishlistId] : [])))
	];
	const accounts = [
		...new Set(bindings.flatMap((b) => (b.accountId ? [b.accountId] : [])))
	];

	/** @type {Record<string, AuditedEntity>} */
	const claims = {};
	for (const w of wishlists) {
		claims[w] = await findOwnedWithAudit(
			gateway,
			await ids.acrossVersions('claims', w)
		);
	}
	/** @type {Record<string, DerivedEntity>} */
	const inboxes = {};
	for (const a of accounts) {
		inboxes[a] = await findOwned(gateway, await ids.acrossVersions('inbox', a));
	}

	return {
		exchangeId,
		serviceAccountId: gateway.accountId,
		exchange,
		roster,
		bindings,
		claims,
		inboxes
	};
}
