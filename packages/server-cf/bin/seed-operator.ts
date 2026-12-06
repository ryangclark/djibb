#!/usr/bin/env node
/**
 * `seed-operator` — provision the platform **operator** account in D1.
 *
 * The operator (`OPERATOR_ACCOUNT_ID`, a fixed singleton mirrored from
 * `packages/protocol/src/list/index.ts`) is the one principal allowed to
 * set privileged `initList` fields and to own platform entities (the Seed
 * Pool List, the Blank Templates). `djibb promote` authenticates as it
 * by sending an issued-credential **bearer token** in the
 * `Authorization` header (ADR 0022).
 *
 * This script seeds two rows: the operator `accounts` row (idempotent —
 * its id never changes) and a fresh `issued_credentials` row — the
 * non-interactive, single-Account, revocable API key of ADR 0022 §4. The
 * printed token is `<credential_id>.<secret>`; only `SHA-256(secret)` is
 * stored, so a DB read can't reconstruct it. Store the token once (e.g.
 * as the `DJIBB_CLI_TOKEN` env promote reads). It is the only secret in
 * the operator scheme — the account id is a public constant.
 *
 *   node bin/seed-operator.ts                 # print the SQL + a fresh token (dry run)
 *   node bin/seed-operator.ts --execute --local    # run it against the local D1
 *   node bin/seed-operator.ts --execute --remote    # run it against prod D1
 *   node bin/seed-operator.ts --rotate --execute --remote   # revoke prior operator tokens first
 *
 * Token minting and SQL live in `lib/seed.ts` (shared with `seed-service`,
 * tested in `test/seedService.test.ts`); the wrangler call in
 * `lib/wrangler.ts`. Runs under plain `node` via TypeScript type-stripping
 * (Node >= 23.6), no build step.
 */

import { buildOperatorSeedSql, mintBearerCredential, OPERATOR_ACCOUNT_ID } from './lib/seed.ts';
import { executeD1File, parseScope } from './lib/wrangler.ts';

const c = {
    bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
    dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
    green: (s: string) => `\x1b[32m${s}\x1b[0m`,
    red: (s: string) => `\x1b[31m${s}\x1b[0m`,
    yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
};
const PASS = c.green('✓');

async function main(): Promise<number> {
    const args = process.argv.slice(2);
    const rotate = args.includes('--rotate');
    const target = parseScope(args);
    if ('error' in target) {
        console.error(c.red(target.error));
        return 1;
    }

    // The bearer token is `<credential_id>.<secret>` (ADR 0022). The
    // credential_id is a public handle; the secret is the only thing that
    // must stay private, and only its SHA-256 is persisted.
    const credential = await mintBearerCredential();
    const { token } = credential;
    const statements = buildOperatorSeedSql({ credential, rotate });

    console.log(c.bold('seed-operator') + c.dim(` — ${OPERATOR_ACCOUNT_ID}`));
    console.log(c.dim('\n── SQL ──'));
    console.log(statements.join('\n').replace(/^/gm, '  '));

    if (target.execute) {
        try {
            executeD1File(target.scope, statements, 'seed-operator');
        } catch (err) {
            console.error(c.red(`\nwrangler execute failed: ${(err as Error).message}`));
            console.error(c.dim('  (is wrangler logged in? is the local D1 migrated?)'));
            return 1;
        }
        console.log(`\n${PASS} operator seeded (${target.scope.replace('--', '')})`);
    } else {
        console.log(
            c.yellow('\ndry run') +
                c.dim(' — nothing executed. Re-run with --execute --local or --execute --remote.')
        );
    }

    // The token is the secret. Print it last so it's the final thing on
    // screen, with how promote consumes it.
    console.log(c.bold('\n── operator CLI token (store this secret) ──'));
    console.log(`  ${c.green(token)}`);
    console.log(c.dim('\n  header:   Authorization: Bearer ' + token));
    console.log(
        c.dim('  promote:  ') +
            `DJIBB_CLI_TOKEN=${token} djibb promote --base https://api.djibb.com`
    );
    // Recommended persistent storage on macOS: stash it in the login
    // keychain once and `promote` reads it automatically (env unset). The
    // Passwords app can't be used — its iCloud-keychain entries aren't
    // readable by the `security` CLI. See `operatorToken` in djibb.ts.
    console.log(c.dim('\n  store (macOS, then `djibb promote` finds it with no env):'));
    console.log(
        c.dim('    ') +
            'security add-generic-password -U -a djibb-operator -s DJIBB_CLI_TOKEN -w'
    );
    console.log(c.dim('    (no value after -w → it prompts; paste the token above. Keeps it out of shell history.)'));
    if (rotate) {
        console.log(c.yellow('\n  --rotate: prior operator tokens were revoked.'));
    }
    return 0;
}

process.exit(await main());
