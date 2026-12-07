#!/usr/bin/env node
/**
 * `seed-service` — provision a **service account** and mint its Bearer
 * token (GH #108). The first user is Hush's backend (Hush ADR 0002), which
 * owns hidden entities as `a/hush` and needs a token that does not expire.
 *
 * The account has no email and no sign-in identity, so nobody can sign in
 * as it, step up to delete it, or get it purged. It is an ordinary
 * account: never the operator, no flags. The token is non-expiring and
 * unbound (`time_expires`/`bound_entity_id` NULL), revocable.
 *
 * Re-running rotates: a new token is minted and printed, then every other
 * live token for the account is revoked (in that order, so a failure
 * partway never leaves no live token). `--revoke` revokes and mints
 * nothing. The previous token stops working as soon as the SQL runs, so
 * update the service's secret right after rotating.
 *
 *   node bin/seed-service.ts --account a/hush                       # dry run: print placeholder SQL, no token
 *   node bin/seed-service.ts --account a/hush --execute --local     # local D1
 *   node bin/seed-service.ts --account a/hush --execute --remote    # prod D1 (mint or rotate)
 *   node bin/seed-service.ts --account a/hush --revoke --execute --remote
 *   node bin/seed-service.ts --account a/hush --execute --local --persist-to <dir>  # isolated local state (e2e)
 *
 * Options: `--name <display name>` (default: the id's name part, used only
 * when the account is first created; warns if given for an existing one),
 * `--label <credential label>` (default `<name> service`). A *new*
 * account's name part may not be 21 chars, the signup id format; an
 * existing one can still be rotated or revoked.
 *
 * Unlike signup (`CreateAccount`), this does not mint a personal
 * workspace: that lives in a Durable Object, which `wrangler d1 execute`
 * can't reach, and a service files nothing under a workspace (Hush ADR
 * 0002, never-do #4). Nothing server-side needs one.
 */

import {
    buildServiceSeedSql,
    checkNewServiceAccountId,
    classifyExistingAccount,
    ignoredNameWarning,
    mintBearerCredential,
    parseSeedServiceArgs,
    parseServiceAccountId,
    sqlString,
} from './lib/seed.ts';
import { executeD1File, parseScope, queryD1 } from './lib/wrangler.ts';

const c = {
    bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
    dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
    green: (s: string) => `\x1b[32m${s}\x1b[0m`,
    red: (s: string) => `\x1b[31m${s}\x1b[0m`,
    yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
};
const PASS = c.green('✓');

async function main(): Promise<number> {
    const parsed = parseSeedServiceArgs(process.argv.slice(2));
    if ('error' in parsed) {
        console.error(c.red(parsed.error));
        return 1;
    }
    const { values, switches } = parsed;

    const rawAccount = values.get('--account');
    if (!rawAccount) {
        console.error(c.red('--account a/<name> is required'));
        return 1;
    }
    let accountId: string;
    try {
        accountId = parseServiceAccountId(rawAccount);
    } catch (err) {
        console.error(c.red((err as Error).message));
        return 1;
    }
    const target = parseScope([...switches]);
    if ('error' in target) {
        console.error(c.red(target.error));
        return 1;
    }

    const persistTo = values.get('--persist-to');
    if (persistTo !== undefined && !(target.execute && target.scope === '--local')) {
        console.error(c.red('--persist-to needs --execute --local'));
        return 1;
    }

    const revokeOnly = switches.has('--revoke');
    const shortName = accountId.slice(2);
    const displayName = values.get('--name') ?? shortName;
    const label = values.get('--label') ?? `${shortName} service`;

    console.log(
        c.bold('seed-service') +
            c.dim(` — ${accountId}${revokeOnly ? ' (revoke)' : ''}`)
    );

    // Look before writing, so a wrong id fails loudly. The SQL is also
    // guarded, so a race here can only turn into a no-op, never a token
    // for someone else's account.
    if (target.execute) {
        let state: ReturnType<typeof classifyExistingAccount>;
        try {
            const [row] = queryD1<{
                email: string | null;
                provider_client_id: string;
                time_deleted: number | null;
            }>(
                target.scope,
                `SELECT email, provider_client_id, time_deleted FROM accounts WHERE id = ${sqlString(accountId)}`,
                persistTo
            );
            state = classifyExistingAccount(accountId, row ?? null);
        } catch (err) {
            console.error(c.red(`\nwrangler query failed: ${(err as Error).message}`));
            console.error(c.dim('  (is wrangler logged in? is the local D1 migrated?)'));
            return 1;
        }
        if (state === 'not-service' || state === 'deleted') {
            console.error(
                c.red(
                    `\n${accountId} exists and is ${state === 'deleted' ? 'deleted' : 'not a service account'}; nothing written.`
                )
            );
            return 1;
        }
        if (revokeOnly && state === 'absent') {
            console.error(c.red(`\n${accountId} does not exist; nothing to revoke.`));
            return 1;
        }
        if (state === 'absent') {
            try {
                checkNewServiceAccountId(accountId);
            } catch (err) {
                console.error(c.red(`\n${(err as Error).message}; nothing written.`));
                return 1;
            }
        }
        console.log(
            c.dim(state === 'absent' ? '  new account' : revokeOnly ? '  existing service account' : '  existing service account: rotating')
        );
        const warning = ignoredNameWarning(accountId, state, values.get('--name'));
        if (warning) console.log(c.yellow(`  ${warning}`));
    }

    if (!target.execute && !revokeOnly) {
        // A dry run doesn't look the account up, so it can't tell creation
        // from rotation; say what --execute would do with this id.
        try {
            checkNewServiceAccountId(accountId);
        } catch (err) {
            console.log(c.yellow(`  note: ${(err as Error).message} (allowed only if it already exists)`));
        }
    }

    // A dry run mints nothing: its SQL carries placeholders, never a real
    // hash, so running it by hand can't replace or revoke a live token.
    const credential = revokeOnly || !target.execute ? null : await mintBearerCredential();
    const statements = buildServiceSeedSql({
        accountId,
        displayName,
        label,
        credential: !target.execute && !revokeOnly ? 'placeholder' : credential,
    });

    console.log(c.dim('\n── SQL ──'));
    console.log(statements.join('\n').replace(/^/gm, '  '));

    if (target.execute) {
        try {
            executeD1File(target.scope, statements, 'seed-service', persistTo);
        } catch (err) {
            console.error(c.red(`\nwrangler execute failed: ${(err as Error).message}`));
            return 1;
        }
        const where = target.scope.replace('--', '');
        console.log(
            `\n${PASS} ${revokeOnly ? 'tokens revoked for' : 'seeded'} ${accountId} (${where})`
        );
    } else {
        console.log(
            c.yellow('\ndry run') +
                c.dim(' — nothing executed. Re-run with --execute --local or --execute --remote.')
        );
    }

    if (!target.execute && !revokeOnly) {
        console.log(
            c.dim('\n  No token printed: a dry run mints nothing. The SQL above holds placeholders; do not run it.')
        );
        return 0;
    }
    if (!credential) return 0;

    // The token is the secret: printed once, last.
    console.log(c.bold(`\n── ${accountId} token (store this secret now; it is not shown again) ──`));
    console.log(`  ${c.green(credential.token)}`);
    console.log(c.dim('\n  header:  Authorization: Bearer <token>'));
    console.log(c.dim('  Any earlier token for this account is now revoked.'));
    return 0;
}

process.exit(await main());
