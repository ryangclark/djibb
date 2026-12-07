#!/usr/bin/env node
/**
 * `npm run e2e:doctor`: check up front what the e2e stack needs, and print
 * one pass/fail line per check with a fix hint for each failure
 * (docs/agents/local-e2e.md, GH #194).
 *
 *   npm run e2e:doctor              every check, including a trial D1 migration
 *   node scripts/e2e/doctor.mjs --only browser
 *                                   one check (e2e:test runs this one first)
 *   (import)                        runDoctor() for run.mjs
 *
 * `npm run e2e` runs the same checks before it starts the stack, minus the
 * trial migration: the stack's first step applies the migrations itself and
 * fails there with the log.
 *
 * Nothing here imports a dependency at load time, so it can report a missing
 * `npm install` instead of crashing on it.
 */

import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNER_PORTS, PORTS, ROOT, childEnv, portEnvVar, portInUse, stackOwnership } from './stack.mjs';

const BIN = join(ROOT, 'node_modules/.bin');
const SERVER_DIR = join(ROOT, 'packages/server-cf');
/** The packages the stack runs; each one's declared deps must be installed. */
const PACKAGES = ['.', 'packages/server-cf', 'apps/djibb-com', 'apps/hush'];

/**
 * The browser the suites use. Playwright's own Chromium by default
 * (`npm run e2e:install` fetches it); `E2E_BROWSER_CHANNEL=chrome` (or any
 * Playwright channel) opts into an installed browser instead.
 * playwright.config.mjs and the browser check share this, so the check
 * launches exactly what the suites will.
 */
export function browserOptions() {
    return {
        channel: process.env.E2E_BROWSER_CHANNEL || undefined,
        headless: !process.env.E2E_HEADED,
    };
}

// ─── Checks ────────────────────────────────────────────────────────────────
// Each returns { ok, detail, fix? }; `fix` says what to run when !ok.

/** True if `name` resolves from `dir` the way Node does: up the node_modules chain. */
function installed(dir, name) {
    for (let d = dir; ; d = dirname(d)) {
        if (existsSync(join(d, 'node_modules', name, 'package.json'))) return true;
        if (d === dirname(d)) return false;
    }
}

function checkDeps() {
    const missing = [];
    for (const rel of PACKAGES) {
        const dir = join(ROOT, rel);
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
            if (!installed(dir, name)) missing.push(`${rel === '.' ? 'root' : rel}: ${name}`);
        }
    }
    for (const bin of ['playwright', 'wrangler', 'vite']) {
        if (!existsSync(join(BIN, bin))) missing.push(`node_modules/.bin/${bin}`);
    }
    if (!missing.length) return { ok: true, detail: `root, ${PACKAGES.slice(1).join(', ')}` };
    const shown = missing.slice(0, 3).join('; ') + (missing.length > 3 ? `; +${missing.length - 3} more` : '');
    return { ok: false, detail: `missing ${shown}`, fix: 'npm install (at the repo root)' };
}

function checkWrangler() {
    const res = spawnSync(join(BIN, 'wrangler'), ['--version'], {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: childEnv({ CI: '1' }),
        timeout: 30_000,
    });
    const version = (res.stdout ?? '').trim().split('\n').pop();
    if (res.status === 0 && version) return { ok: true, detail: `wrangler ${version}` };
    const why = res.error?.message || (res.stderr ?? '').trim().split('\n').pop() || `exit ${res.status}`;
    return { ok: false, detail: `node_modules/.bin/wrangler does not run (${why})`, fix: 'npm install (at the repo root)' };
}

async function checkBrowser() {
    const { channel, headless } = browserOptions();
    const what = channel ? `channel '${channel}'` : `Playwright's Chromium${headless ? ' (headless shell)' : ''}`;
    let chromium;
    try {
        ({ chromium } = await import('@playwright/test'));
    } catch {
        return { ok: false, detail: `${what}: @playwright/test is not installed`, fix: 'npm install (at the repo root)' };
    }
    try {
        const browser = await chromium.launch({ channel, headless, timeout: 30_000 });
        const version = browser.version();
        await browser.close();
        return { ok: true, detail: `${what} ${version}` };
    } catch (err) {
        const missing = /Executable doesn't exist|is not found at|Chromium distribution .* is not found/i.test(err.message);
        const first = err.message.split('\n')[0].replace(/^browserType\.launch: /, '');
        if (channel) {
            return {
                ok: false,
                detail: `${what} won't launch: ${first}`,
                fix: `install that browser, or unset E2E_BROWSER_CHANNEL to use Playwright's Chromium (npm run e2e:install)`,
            };
        }
        return {
            ok: false,
            detail: missing ? `${what} is not installed for this Playwright version` : `${what} won't launch: ${first}`,
            fix: 'npm run e2e:install   (or E2E_BROWSER_CHANNEL=chrome to use installed Google Chrome)',
        };
    }
}

/**
 * Every process listening on `p` (any address: 127.0.0.1 and [::1] can be
 * held by different processes), via lsof: `{ pid, command }[]`. Empty if
 * lsof is missing or can't see the holder (e.g. another user's process).
 */
function listeners(p) {
    let out = '';
    try {
        out = execFileSync('lsof', ['-nP', `-iTCP:${p}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8' });
    } catch {
        return [];
    }
    // -F output: a `p<pid>` line starts each process, its `c<command>` follows.
    const found = [];
    for (const line of out.split('\n')) {
        if (line.startsWith('p')) found.push({ pid: Number(line.slice(1)), command: '?' });
        else if (line.startsWith('c') && found.length) found[found.length - 1].command = line.slice(1);
    }
    return found;
}

function pgidOf(pid) {
    try {
        return Number(execFileSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim());
    } catch {
        return NaN;
    }
}

/**
 * One result per port. A busy port passes when the e2e harness holds it:
 * a live stack (`npm run e2e:test` works against it) or a dead run's
 * leftovers (the next start reaps them). Anything else fails, named.
 */
async function checkPorts() {
    const owner = stackOwnership();
    const ourGroups = new Set(owner.groups.map(g => g.pid));
    const results = [];
    for (const [name, p] of Object.entries(PORTS)) {
        const label = `port ${p} (${name})`;
        if (OWNER_PORTS.has(p)) {
            results.push({ label, ok: false, detail: "one of the owner's dev ports", fix: `set ${portEnvVar(name)} to another port` });
            continue;
        }
        if (!(await portInUse(p))) {
            results.push({ label, ok: true, detail: 'free' });
            continue;
        }
        const held = listeners(p);
        if (!held.length) {
            results.push({
                label,
                ok: false,
                detail: "in use; couldn't identify the listener (lsof missing, or another user's process)",
                fix: `find what holds it (lsof -nP -iTCP:${p}), stop it, or set ${portEnvVar(name)}=<free port>`,
            });
            continue;
        }
        // Ours only if every listener is in a harness group.
        const foreign = held.filter(h => !ourGroups.has(pgidOf(h.pid)));
        if (foreign.length) {
            results.push({
                label,
                ok: false,
                detail: `in use by ${foreign.map(h => `pid ${h.pid} (${h.command})`).join(', ')}`,
                fix: `stop ${foreign.length > 1 ? 'those processes' : 'that process'}, or set ${portEnvVar(name)}=<free port>`,
            });
        } else if (owner.live) {
            results.push({ label, ok: true, detail: `held by the running e2e stack (pid ${owner.live}); use npm run e2e:test, or stop it before npm run e2e` });
        } else {
            results.push({ label, ok: true, detail: 'held by leftovers of a crashed e2e run; the next start reaps them' });
        }
    }
    return results;
}

/**
 * Apply every D1 migration to a throwaway local database, exactly as the
 * stack does (about 3 s). Proves the migrations and wrangler's local D1 work
 * without touching `.e2e/state` (which a running stack may be using).
 */
function checkMigrations() {
    const dir = mkdtempSync(join(tmpdir(), 'djibb-e2e-doctor-'));
    try {
        const res = spawnSync(
            join(BIN, 'wrangler'),
            ['d1', 'migrations', 'apply', 'djibb-auth', '--local', '--persist-to', dir],
            { cwd: SERVER_DIR, encoding: 'utf8', env: childEnv({ CI: '1' }), timeout: 120_000 }
        );
        if (res.status === 0) {
            // wrangler redraws its table per migration: count distinct names.
            const n = new Set(res.stdout.match(/\b\d{4}_\w+\.sql\b/g) ?? []).size;
            return { ok: true, detail: `${n} applied to a scratch D1` };
        }
        const out = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().split('\n');
        const line = out.find(l => /error|✘/i.test(l)) ?? out.pop() ?? `exit ${res.status}`;
        return { ok: false, detail: line.trim(), fix: 'see packages/server-cf/migrations; run the same apply by hand for the full output' };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

// ─── Run + report ──────────────────────────────────────────────────────────

/** Every check by name; `ports` expands to one line per port. */
const CHECKS = {
    deps: async () => [{ label: 'node_modules', ...checkDeps() }],
    wrangler: async () => [{ label: 'wrangler', ...checkWrangler() }],
    browser: async () => [{ label: 'browser', ...(await checkBrowser()) }],
    ports: checkPorts,
    migrations: async () => [{ label: 'D1 migrations', ...checkMigrations() }],
};

const c = {
    dim: s => `\x1b[2m${s}\x1b[0m`,
    green: s => `\x1b[32m${s}\x1b[0m`,
    red: s => `\x1b[31m${s}\x1b[0m`,
    cyan: s => `\x1b[36m${s}\x1b[0m`,
};

/**
 * Run the named checks, print the table, return true if all passed.
 * A dependency failure skips the checks that need dependencies.
 *
 * @param {{ only?: (keyof typeof CHECKS)[] }} [opts]
 */
export async function runDoctor({ only = Object.keys(CHECKS) } = {}) {
    const rows = [];
    let depsOk = true;
    for (const name of only) {
        if (!depsOk && name !== 'ports') {
            rows.push({ label: name, ok: false, detail: 'skipped: dependencies missing', skipped: true });
            continue;
        }
        const results = await CHECKS[name]();
        rows.push(...results);
        if (name === 'deps' && !results[0].ok) depsOk = false;
    }
    const width = Math.max(...rows.map(r => r.label.length));
    console.log(`${c.cyan('[e2e]')} doctor`);
    for (const r of rows) {
        const mark = r.ok ? c.green(' ok ') : r.skipped ? c.dim('skip') : c.red('FAIL');
        console.log(`  ${mark}  ${r.label.padEnd(width)}  ${r.ok ? c.dim(r.detail) : r.detail}`);
        if (!r.ok && r.fix) console.log(`        ${' '.repeat(width)}  ${c.cyan('fix:')} ${r.fix}`);
    }
    return rows.every(r => r.ok);
}

// ─── CLI: npm run e2e:doctor ───────────────────────────────────────────────

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const i = process.argv.indexOf('--only');
    const value = i > 0 ? process.argv[i + 1] : undefined;
    if (i > 0 && (!value || value.startsWith('-'))) {
        console.error(`--only needs a comma-separated list of checks: ${Object.keys(CHECKS).join(', ')}`);
        process.exit(2);
    }
    const only = value?.split(',');
    const unknown = (only ?? []).filter(n => !(n in CHECKS));
    if (unknown.length) {
        console.error(`unknown check(s): ${unknown.join(', ')}; known: ${Object.keys(CHECKS).join(', ')}`);
        process.exit(2);
    }
    const ok = await runDoctor({ only });
    if (!ok) console.log(c.red('\nFix the FAIL lines above, then rerun npm run e2e:doctor.'));
    process.exit(ok ? 0 : 1);
}
