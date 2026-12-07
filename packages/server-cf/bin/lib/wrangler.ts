/**
 * The Node-side I/O of the seed CLIs: run SQL against the `djibb-auth` D1
 * through `wrangler d1 execute`, locally or remotely. Kept apart from the
 * pure `seed.ts` (which also runs inside workerd for tests).
 *
 * wrangler resolves the D1 binding from `packages/server-cf/wrangler.toml`,
 * so every call runs from the package root (this file is
 * `packages/server-cf/bin/lib/…`).
 */

import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** D1 binding's database name (see packages/server-cf/wrangler.toml). */
export const D1_DATABASE = 'djibb-auth';

export type D1Scope = '--local' | '--remote';

const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Parse `--execute` / `--local` / `--remote`. With `--execute`, exactly one
 * of `--local` / `--remote` is required — there is no default target, so a
 * forgotten flag can never write to production.
 */
export function parseScope(
    args: string[]
): { execute: false } | { execute: true; scope: D1Scope } | { error: string } {
    const execute = args.includes('--execute');
    const local = args.includes('--local');
    const remote = args.includes('--remote');
    if (!execute) return { execute: false };
    if (local === remote) {
        return { error: 'with --execute, pass exactly one of --local or --remote' };
    }
    return { execute: true, scope: local ? '--local' : '--remote' };
}

/**
 * `--persist-to <dir>` for a local run against a non-default state directory
 * (the e2e harness's isolated wrangler state, docs/agents/local-e2e.md).
 * Refused with `--remote`: there is no remote persistence to point at.
 */
function persistArgs(scope: D1Scope, persistTo: string | undefined): string[] {
    if (persistTo === undefined) return [];
    if (scope !== '--local') throw new Error('--persist-to needs --local');
    return ['--persist-to', resolve(persistTo)];
}

/**
 * Run a SQL file's worth of statements; output streams to the terminal.
 * The temp file is deleted afterwards, even when wrangler fails.
 */
export function executeD1File(
    scope: D1Scope,
    statements: string[],
    tag: string,
    persistTo?: string
): void {
    const sqlFile = join(tmpdir(), `djibb-${tag}-${Date.now()}.sql`);
    writeFileSync(sqlFile, statements.join('\n') + '\n', 'utf8');
    try {
        execFileSync(
            'npx',
            ['wrangler', 'd1', 'execute', D1_DATABASE, scope, ...persistArgs(scope, persistTo), '--file', sqlFile],
            { cwd: SERVER_DIR, stdio: 'inherit' }
        );
    } finally {
        rmSync(sqlFile, { force: true });
    }
}

/** Run one read query and return its rows (`wrangler … --json`). */
export function queryD1<T>(scope: D1Scope, sql: string, persistTo?: string): T[] {
    const out = execFileSync(
        'npx',
        ['wrangler', 'd1', 'execute', D1_DATABASE, scope, ...persistArgs(scope, persistTo), '--json', '--command', sql],
        { cwd: SERVER_DIR, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }
    );
    const parsed = JSON.parse(out) as Array<{ results?: T[] }>;
    return parsed[0]?.results ?? [];
}
