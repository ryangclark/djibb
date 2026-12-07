// Who djibb's own records bind to an Exchange's slots. The binding lives in
// the Exchange's roster, a hidden entity owned by `a/hush` at an id derived
// from the keyring (Hush ADR 0005/0006), which no participant, not even the
// Organizer, can read. So this reads it as the service would, with the
// run's throwaway token and keyring from .e2e/config/hush/.env.
//
// Test-only: it reads secrets the app keeps in service.js. They are the
// stack's per-run throwaway ones and never leave this process.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { E2E_DIR, ROOT } from '../stack.mjs';
import { djibbPull } from './accounts.mjs';

const { ids, parseKeyring } = await import(join(ROOT, 'apps/hush/src/lib/server/ids.js'));
const { parseRosterSlot } = await import(join(ROOT, 'apps/hush/src/lib/records/rosterSlot.js'));

function serviceConfig() {
    const env = readFileSync(join(E2E_DIR, 'config/hush/.env'), 'utf8');
    const get = key => env.match(new RegExp(`^${key}=(?:"([^"]*)"|'([^']*)')$`, 'm'))?.slice(1).find(v => v !== undefined);
    const token = get('DJIBB_SERVICE_TOKEN');
    const keyring = get('HUSH_ID_KEYRING');
    if (!token || !keyring) throw new Error('no service token/keyring in .e2e/config/hush/.env: is the stack running?');
    return { token, keyring: parseKeyring(keyring) };
}

/**
 * Claims(W) as the service sees it (its owner): its derived id, every
 * member's role, its default role, and its live rows. Nobody else can read
 * all of this; the giftee can read none of it.
 *
 * @param {string} wishlistId
 * @returns {Promise<{ id: string, members: Record<string, string>, defaultRole: string | undefined, description: string, items: Record<string, any>[] }>}
 */
export async function hushClaims(wishlistId) {
    const { token, keyring } = serviceConfig();
    const id = await ids(keyring).claims(wishlistId);
    const { root, items } = await djibbPull(token, id);
    const accounts = root?.authorization_rules?.authorized_accounts ?? {};
    return {
        id,
        members: Object.fromEntries(Object.entries(accounts).map(([a, v]) => [a, v?.role])),
        defaultRole: root?.authorization_rules?.default_role,
        description: root?.description ?? '',
        items,
    };
}

/**
 * `{ slotItemId: accountId | null }` for every slot line in the Exchange's
 * roster, read from djibb with the service's token. Only lines at the
 * derived ids count, as in the service's own `parseRoster`.
 *
 * @param {string} exchangeId
 * @param {string[]} slotIds
 * @returns {Promise<Record<string, string | null>>}
 */
export async function rosterBindings(exchangeId, slotIds) {
    const lines = await rosterLines(exchangeId, slotIds);
    return Object.fromEntries(Object.entries(lines).map(([slotId, line]) => [slotId, line?.accountId ?? null]));
}

/**
 * Each slot's whole roster line (`RosterSlot`: link, account, Wishlist,
 * lens), or `null` for a slot with no line, read as the service.
 *
 * @param {string} exchangeId
 * @param {string[]} slotIds
 * @returns {Promise<Record<string, import('../../../apps/hush/src/lib/records/rosterSlot.js').RosterSlot | null>>}
 */
export async function rosterLines(exchangeId, slotIds) {
    const { token, keyring } = serviceConfig();
    const derive = ids(keyring);
    const rosterId = await derive.roster(exchangeId);
    const { items } = await djibbPull(token, rosterId);
    /** @type {Record<string, any>} */
    const out = {};
    for (const slotId of slotIds) {
        const lineIds = await derive.acrossVersions('rosterSlot', exchangeId, slotId);
        const line = items.find(i => i.name === slotId && lineIds.includes(i.id));
        out[slotId] = line ? parseRosterSlot(line.description) : null;
    }
    return out;
}
