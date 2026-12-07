/**
 * `seed-service` (GH #108, Hush ADR 0002): the operator CLI that seeds a
 * non-operator **service account** and mints its non-expiring Bearer
 * token. The CLI itself only shells out to `wrangler d1 execute`; every
 * row it writes comes from the pure builders in `bin/lib/seed.ts`, so
 * these tests run that exact SQL against the test D1 and then check the
 * result through the real auth seam (`VerifyBearerCredential`).
 */

import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { OPERATOR_ACCOUNT_ID } from '@djibb/protocol/list';
import { VerifyBearerCredential } from '../src/auth/d1';
import { GetWorkspacesByAccountId } from '../src/workspace/service';
import {
    OPERATOR_ACCOUNT_ID as BIN_OPERATOR_ACCOUNT_ID,
    buildOperatorSeedSql,
    buildServiceSeedSql,
    checkNewServiceAccountId,
    ignoredNameWarning,
    mintBearerCredential,
    parseSeedServiceArgs,
    parseServiceAccountId,
    serviceProviderClientId,
    type SeedCredential,
} from '../bin/lib/seed';
import { ensureD1Schema, resetWorkspaceData } from './helpers/d1';

beforeAll(async () => {
    await ensureD1Schema();
});
beforeEach(async () => {
    await resetWorkspaceData();
});

/** Run the builder's statements in order, as `wrangler d1 execute --file` does. */
async function runSql(statements: string[]): Promise<void> {
    for (const stmt of statements) {
        await env.DJIBB_AUTH.prepare(stmt).run();
    }
}

async function seedService(
    accountId: string,
    mode: 'mint' | 'revoke' = 'mint',
): Promise<SeedCredential> {
    const credential = await mintBearerCredential();
    await runSql(
        buildServiceSeedSql({
            accountId,
            displayName: 'Hush',
            label: 'hush service',
            credential: mode === 'mint' ? credential : null,
        }),
    );
    return credential;
}

async function credentialRows(accountId: string) {
    const { results } = await env.DJIBB_AUTH.prepare(
        `SELECT credential_id, time_expires, time_revoked, bound_entity_id, label
         FROM issued_credentials WHERE account_id = ? ORDER BY time_created, rowid`,
    )
        .bind(accountId)
        .all<{
            credential_id: string;
            time_expires: number | null;
            time_revoked: number | null;
            bound_entity_id: string | null;
            label: string | null;
        }>();
    return results;
}

describe('seed-service account', () => {
    it('creates an account with no email, no flags and no sign-in identity', async () => {
        await seedService('a/hush');

        const row = await env.DJIBB_AUTH.prepare(
            `SELECT * FROM accounts WHERE id = ?`,
        )
            .bind('a/hush')
            .first<Record<string, unknown>>();

        expect(row).toMatchObject({
            id: 'a/hush',
            display_name: 'Hush',
            email: null,
            email_verified: 0,
            flags: null,
            user_name: null,
            time_deleted: null,
            provider_name: 'djibb',
            provider_client_id: serviceProviderClientId('a/hush'),
        });
        // Not an email, so no magic-link or Google lookup can land on it.
        expect(row?.provider_client_id).not.toContain('@');
    });

    it('is not the operator: the token resolves to the service account only', async () => {
        const { token } = await seedService('a/hush');

        const resolved = await VerifyBearerCredential(env.DJIBB_AUTH, token);
        expect(resolved?.account.id).toBe('a/hush');
        expect(resolved?.account.id).not.toBe(OPERATOR_ACCOUNT_ID);
        expect(resolved?.account.flags).toBeNull();
        expect(resolved?.account.email).toBeNull();
    });

    it('refuses the operator id and anything that is not a plain account id', () => {
        expect(() => parseServiceAccountId(OPERATOR_ACCOUNT_ID)).toThrow(
            /operator/,
        );
        expect(() => parseServiceAccountId('hush')).toThrow();
        expect(() => parseServiceAccountId('w/hush')).toThrow();
        expect(() => parseServiceAccountId("a/hu'sh")).toThrow();
        expect(() => parseServiceAccountId('a/')).toThrow();
        expect(parseServiceAccountId('a/hush')).toBe('a/hush');
    });

    it("refuses to create a service account with a 21-char id suffix, signup's format", () => {
        // Signup ids are `a/` + 21 random url-safe chars (`newId('account')`).
        expect(() => checkNewServiceAccountId(`a/${'h'.repeat(21)}`)).toThrow(
            /21/,
        );
        expect(() => checkNewServiceAccountId(`a/${'h'.repeat(20)}`)).not.toThrow();
        expect(() => checkNewServiceAccountId(`a/${'h'.repeat(22)}`)).not.toThrow();
    });

    it('still rotates and revokes an existing service account with a 21-char id', async () => {
        // Created before the guard existed. Only *creating* such an id is
        // refused; the account it already is must stay manageable.
        const legacy = `a/${'h'.repeat(21)}`;
        expect(parseServiceAccountId(legacy)).toBe(legacy);

        const first = await seedService(legacy);
        const second = await seedService(legacy);
        expect(await VerifyBearerCredential(env.DJIBB_AUTH, first.token)).toBeNull();
        expect(
            (await VerifyBearerCredential(env.DJIBB_AUTH, second.token))?.account.id,
        ).toBe(legacy);

        await seedService(legacy, 'revoke');
        expect(await VerifyBearerCredential(env.DJIBB_AUTH, second.token)).toBeNull();
    });

    it('mirrors the protocol operator id', () => {
        expect(BIN_OPERATOR_ACCOUNT_ID).toBe(OPERATOR_ACCOUNT_ID);
    });

    it('mints a non-expiring, unbound token', async () => {
        const { token, credentialId } = await seedService('a/hush');

        const [row] = await credentialRows('a/hush');
        expect(row).toMatchObject({
            credential_id: credentialId,
            time_expires: null,
            time_revoked: null,
            bound_entity_id: null,
            label: 'hush service',
        });

        // Still valid a decade out.
        const tenYears = Math.floor(Date.now() / 1000) + 10 * 365 * 86400;
        const resolved = await VerifyBearerCredential(env.DJIBB_AUTH, token, {
            now: tenYears,
        });
        expect(resolved?.account.id).toBe('a/hush');
        expect(resolved?.bound_entity_id).toBeNull();
    });

    it('stores only the hash of the secret', async () => {
        const { token, credentialId } = await seedService('a/hush');
        const secret = token.slice(credentialId.length + 1);

        const { results } = await env.DJIBB_AUTH.prepare(
            `SELECT * FROM issued_credentials`,
        ).all();
        expect(JSON.stringify(results)).not.toContain(secret);
    });

    it('re-running rotates: the old token stops working, the new one works', async () => {
        const first = await seedService('a/hush');
        const second = await seedService('a/hush');

        expect(
            await VerifyBearerCredential(env.DJIBB_AUTH, first.token),
        ).toBeNull();
        expect(
            (await VerifyBearerCredential(env.DJIBB_AUTH, second.token))
                ?.account.id,
        ).toBe('a/hush');

        // The revoked row is kept for history, and the account isn't duplicated.
        const rows = await credentialRows('a/hush');
        expect(rows).toHaveLength(2);
        expect(rows[0]!.time_revoked).not.toBeNull();
        expect(rows[1]!.time_revoked).toBeNull();
        const { count } = (await env.DJIBB_AUTH.prepare(
            `SELECT COUNT(*) AS count FROM accounts WHERE id = 'a/hush'`,
        ).first<{ count: number }>())!;
        expect(count).toBe(1);
    });

    it('rotation never leaves the account without a live token, whatever statement fails', async () => {
        // `wrangler d1 execute --file` is not one transaction: a failure
        // partway leaves the earlier statements applied. So every prefix
        // of the rotation SQL must leave at least one working token.
        const next = await mintBearerCredential();
        const rotation = buildServiceSeedSql({
            accountId: 'a/hush',
            displayName: 'Hush',
            label: 'hush service',
            credential: next,
        });

        for (let applied = 0; applied <= rotation.length; applied++) {
            await resetWorkspaceData();
            const first = await seedService('a/hush');
            await runSql(rotation.slice(0, applied));

            const firstWorks =
                (await VerifyBearerCredential(env.DJIBB_AUTH, first.token)) !==
                null;
            const nextWorks =
                (await VerifyBearerCredential(env.DJIBB_AUTH, next.token)) !==
                null;
            expect(
                firstWorks || nextWorks,
                `no live token after ${applied}/${rotation.length} statements`,
            ).toBe(true);
            if (applied === rotation.length) {
                expect(firstWorks).toBe(false);
                expect(nextWorks).toBe(true);
            }
        }
    });

    it('dry-run SQL uses placeholders, is marked, and cannot lock the service out if run', async () => {
        const live = await seedService('a/hush');
        const dryRun = buildServiceSeedSql({
            accountId: 'a/hush',
            displayName: 'Hush',
            label: 'hush service',
            credential: 'placeholder',
        });

        expect(dryRun[0]).toMatch(/^-- DRY RUN.*do not run this SQL/);
        const sql = dryRun.join('\n');
        expect(sql).toContain('<secret_hash>');
        expect(sql).not.toMatch(/[0-9a-f]{64}/);

        // Someone runs it anyway: every credential statement fails, so the
        // live token is neither replaced nor revoked.
        for (const stmt of dryRun) {
            await env.DJIBB_AUTH.prepare(stmt).run().catch(() => undefined);
        }
        expect(
            (await VerifyBearerCredential(env.DJIBB_AUTH, live.token))?.account.id,
        ).toBe('a/hush');
        expect(await credentialRows('a/hush')).toHaveLength(1);
    });

    it('--revoke revokes every live token and mints none', async () => {
        const first = await seedService('a/hush');
        await seedService('a/hush', 'revoke');

        expect(
            await VerifyBearerCredential(env.DJIBB_AUTH, first.token),
        ).toBeNull();
        const rows = await credentialRows('a/hush');
        expect(rows).toHaveLength(1);
        expect(rows[0]!.time_revoked).not.toBeNull();
    });

    it('never mints a token for an existing non-service account', async () => {
        // A real person who happens to hold the id (or a typo'd id).
        await env.DJIBB_AUTH.prepare(
            `INSERT INTO accounts (id, display_name, email, email_verified,
                provider_name, provider_client_id, time_created, time_updated)
             VALUES ('a/person', 'Person', 'p@example.com', 1, 'djibb',
                'p@example.com', unixepoch(), unixepoch())`,
        ).run();
        await env.DJIBB_AUTH.prepare(
            `INSERT INTO issued_credentials (credential_id, secret_hash, account_id, time_created)
             VALUES ('c/existing', 'x', 'a/person', unixepoch())`,
        ).run();

        const { token } = await seedService('a/person');
        await seedService('a/person', 'revoke');

        expect(await VerifyBearerCredential(env.DJIBB_AUTH, token)).toBeNull();
        const rows = await credentialRows('a/person');
        expect(rows).toEqual([
            expect.objectContaining({
                credential_id: 'c/existing',
                time_revoked: null,
            }),
        ]);
        const person = await env.DJIBB_AUTH.prepare(
            `SELECT email FROM accounts WHERE id = 'a/person'`,
        ).first<{ email: string }>();
        expect(person?.email).toBe('p@example.com');
    });

    it('has no workspace, and the deletion purge never selects it', async () => {
        await seedService('a/hush');

        expect(
            await GetWorkspacesByAccountId(env.DJIBB_AUTH, 'a/hush'),
        ).toEqual([]);
        // The purge sweep only selects tombstoned rows; a service account
        // has no session, so it can never reach `POST /account/delete`.
        const row = await env.DJIBB_AUTH.prepare(
            `SELECT time_deleted, time_purged FROM accounts WHERE id = 'a/hush'`,
        ).first();
        expect(row).toEqual({ time_deleted: null, time_purged: null });
    });
});

describe('seed-operator SQL (shared builders)', () => {
    it('seeds the operator and a working non-expiring token', async () => {
        const credential = await mintBearerCredential();
        await runSql(buildOperatorSeedSql({ credential, rotate: false }));

        const resolved = await VerifyBearerCredential(
            env.DJIBB_AUTH,
            credential.token,
        );
        expect(resolved?.account.id).toBe(OPERATOR_ACCOUNT_ID);
        const [row] = await credentialRows(OPERATOR_ACCOUNT_ID);
        expect(row?.time_expires).toBeNull();
    });

    it('--rotate revokes the prior operator tokens', async () => {
        const first = await mintBearerCredential();
        await runSql(buildOperatorSeedSql({ credential: first, rotate: false }));
        const second = await mintBearerCredential();
        await runSql(buildOperatorSeedSql({ credential: second, rotate: true }));

        expect(
            await VerifyBearerCredential(env.DJIBB_AUTH, first.token),
        ).toBeNull();
        expect(
            (await VerifyBearerCredential(env.DJIBB_AUTH, second.token))
                ?.account.id,
        ).toBe(OPERATOR_ACCOUNT_ID);
    });
});

describe('seed-service arguments', () => {
    it('parses value flags and switches into one map', () => {
        const parsed = parseSeedServiceArgs([
            '--account', 'a/hush', '--name', 'Hush', '--execute', '--local',
        ]);
        expect(parsed).toEqual({
            values: new Map([
                ['--account', 'a/hush'],
                ['--name', 'Hush'],
            ]),
            switches: new Set(['--execute', '--local']),
        });
    });

    it('takes --persist-to as a value flag (isolated local state)', () => {
        const parsed = parseSeedServiceArgs([
            '--account', 'a/hush', '--execute', '--local',
            '--persist-to', '/tmp/e2e-state',
        ]);
        expect(parsed).toEqual({
            values: new Map([
                ['--account', 'a/hush'],
                ['--persist-to', '/tmp/e2e-state'],
            ]),
            switches: new Set(['--execute', '--local']),
        });
    });

    it('rejects a value flag whose value is missing', () => {
        expect(parseSeedServiceArgs(['--account', 'a/hush', '--name'])).toEqual({
            error: expect.stringMatching(/--name needs a value/),
        });
    });

    it('rejects a value flag followed by another flag instead of a value', () => {
        // Before: `--name --execute` swallowed `--execute` during
        // validation, then `--name` silently fell back to the default.
        expect(
            parseSeedServiceArgs([
                '--account', 'a/hush', '--name', '--execute', '--local',
            ]),
        ).toEqual({ error: expect.stringMatching(/--name needs a value/) });
        expect(
            parseSeedServiceArgs(['--account', '--remote']),
        ).toEqual({ error: expect.stringMatching(/--account needs a value/) });
    });

    it('rejects unknown and repeated flags', () => {
        expect(parseSeedServiceArgs(['--acount', 'a/hush'])).toEqual({
            error: expect.stringMatching(/unknown argument: --acount/),
        });
        expect(
            parseSeedServiceArgs(['--account', 'a/hush', '--account', 'a/other']),
        ).toEqual({ error: expect.stringMatching(/--account given twice/) });
    });

    it('warns that --name is ignored for an existing account', () => {
        expect(ignoredNameWarning('a/hush', 'service', 'Hush')).toMatch(
            /--name is ignored/,
        );
        expect(ignoredNameWarning('a/hush', 'service', undefined)).toBeNull();
        expect(ignoredNameWarning('a/hush', 'absent', 'Hush')).toBeNull();
    });
});
