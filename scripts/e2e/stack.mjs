#!/usr/bin/env node
/**
 * The agent e2e stack: local djibb (`wrangler dev`), djibb.com and Hush
 * (`vite dev`), isolated from the owner's own dev setup
 * (docs/agents/local-e2e.md, GH #192).
 *
 *   npm run e2e:stack     start it, print the URLs, run until Ctrl-C
 *   (import)              startStack() / stack.stop() for run.mjs
 *
 * Isolation, by construction:
 *   - Its own ports (PORTS below), never 8787 / 5173 / 5174 / 9229.
 *   - Its own wrangler state, `.e2e/state/` (gitignored), wiped every start.
 *   - Its own config, generated into `.e2e/config/` (gitignored):
 *     wrangler gets it with `--env-file`, which makes wrangler skip
 *     `.dev.vars`; the apps get it with `DJIBB_ENV_DIR`, which moves Vite's
 *     and SvelteKit's .env lookup off the app directory. Nothing here reads,
 *     copies or writes `packages/server-cf/.dev.vars` or an app's `.env`.
 *   - Throwaway secrets only: a fresh HUSH_ID_KEYRING per start, and an
 *     `a/hush` token minted by `seed-service --local --persist-to` into the
 *     isolated D1. Never `--remote`, never OAuth secrets.
 *
 * Every process runs in its own process group, so teardown takes wrangler's
 * workerd and Vite's children with it, on success, failure or Ctrl-C. A
 * crashed run's leftovers are reaped from `.e2e/pids.json` at the next start.
 */

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const E2E_DIR = join(ROOT, '.e2e');
export const STACK_FILE = join(E2E_DIR, 'stack.json');

const STATE_DIR = join(E2E_DIR, 'state');
const CONFIG_DIR = join(E2E_DIR, 'config');
const LOG_DIR = join(E2E_DIR, 'logs');
const PIDS_FILE = join(E2E_DIR, 'pids.json');

const SERVER_DIR = join(ROOT, 'packages/server-cf');
const DJIBB_COM_DIR = join(ROOT, 'apps/djibb-com');
const HUSH_DIR = join(ROOT, 'apps/hush');
const BIN = join(ROOT, 'node_modules/.bin');

const port = (name, fallback) => Number(process.env[name] ?? fallback);

/** Off the owner's 8787 / 5173 / 5174 / 9229; override with E2E_*_PORT. */
export const PORTS = {
    worker: port('E2E_WORKER_PORT', 8790),
    inspector: port('E2E_INSPECTOR_PORT', 9330),
    djibbCom: port('E2E_DJIBB_COM_PORT', 5190),
    hush: port('E2E_HUSH_PORT', 5191),
};

export const OWNER_PORTS = new Set([8787, 5173, 5174, 9229]);

const READY_TIMEOUT_MS = 90_000;
const STOP_GRACE_MS = 5_000;

const c = {
    dim: s => `\x1b[2m${s}\x1b[0m`,
    bold: s => `\x1b[1m${s}\x1b[0m`,
    green: s => `\x1b[32m${s}\x1b[0m`,
    red: s => `\x1b[31m${s}\x1b[0m`,
    cyan: s => `\x1b[36m${s}\x1b[0m`,
};
const log = msg => console.log(`${c.cyan('[e2e]')} ${msg}`);

// ─── Preflight ─────────────────────────────────────────────────────────────

/** True if something accepts connections on localhost:port. */
export function portInUse(p) {
    return new Promise(done => {
        const sock = connect({ host: 'localhost', port: p });
        sock.once('connect', () => {
            sock.destroy();
            done(true);
        });
        sock.once('error', () => done(false));
        sock.setTimeout(1000, () => {
            sock.destroy();
            done(false);
        });
    });
}

/** `ps -o lstart=` for `pid` (its start time), or '' if it's gone. */
function startOf(pid) {
    try {
        return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    } catch {
        return '';
    }
}

/** Every live process in process group `pgid`: `{ pid, command }`. */
function groupMembers(pgid) {
    let out = '';
    try {
        out = execFileSync('ps', ['-axo', 'pid=,pgid=,command='], { encoding: 'utf8' });
    } catch {
        return [];
    }
    return out
        .split('\n')
        .map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
        .filter(m => m && Number(m[2]) === pgid)
        .map(m => ({ pid: Number(m[1]), command: m[3] }));
}

/**
 * True if a command line is one this harness launched: it names the
 * harness's state dir, or one of its ports. Never matches on a bare
 * `node`/`vite`/`wrangler`, which could be the owner's.
 */
function looksLikeOurs(command) {
    if (command.includes(E2E_DIR)) return true;
    return Object.values(PORTS).some(p =>
        new RegExp(`(--port[= ]${p}\\b|--inspector-port[= ]${p}\\b|:${p}\\b)`).test(command)
    );
}

/**
 * What `.e2e/pids.json` holds: the harness process that owns the stack and
 * each child group it started, each with its start time, so a reused pid is
 * never mistaken for ours.
 *
 * @typedef {{ harness: { pid: number, start: string }, children: { name: string, pid: number, start: string }[] }} PidsFile
 */

/**
 * Who owns the stack recorded in `.e2e/pids.json`, by the same rules the
 * reaper uses:
 *   - `live`: the harness pid, if that harness is still running (same
 *     start time, so a reused pid doesn't count);
 *   - `groups`: the recorded child process groups that are still ours:
 *     (a) the leader, if still alive, has the recorded start time, and
 *     (b) some member's command line carries an e2e marker. A group whose
 *     leader died but whose workerd still holds a port counts too.
 * `e2e:doctor` uses this to tell a port held by the harness from one held
 * by something else.
 *
 * @returns {{ live: number | null, groups: { name: string, pid: number, members: { pid: number, command: string }[] }[] }}
 */
export function stackOwnership() {
    /** @type {PidsFile | null} */
    let recorded = null;
    try {
        recorded = JSON.parse(readFileSync(PIDS_FILE, 'utf8'));
    } catch {
        /* none, or unreadable: nothing we can trust */
    }
    let live = null;
    if (recorded?.harness && recorded.harness.pid !== process.pid) {
        const { pid, start } = recorded.harness;
        if (start && startOf(pid) === start) live = pid;
    }
    const groups = [];
    for (const { name, pid, start } of recorded?.children ?? []) {
        const members = groupMembers(pid);
        if (!members.length) continue;
        const leader = members.find(m => m.pid === pid);
        if (leader && startOf(pid) !== start) continue; // pid reused by something else
        if (!members.some(m => looksLikeOurs(m.command))) continue;
        groups.push({ name, pid, members });
    }
    return { live, groups };
}

/**
 * Before starting: refuse if a live harness still owns a stack, else kill
 * the process groups a dead one left behind (stackOwnership's `groups`).
 */
async function reapLeftovers() {
    if (!existsSync(PIDS_FILE)) return;
    const { live, groups } = stackOwnership();
    if (live) {
        throw new Error(
            `an e2e stack is already running (pid ${live}). Stop it (Ctrl-C in its shell, or kill ${live}) ` +
                'or run suites against it with `npm run e2e:test`.'
        );
    }
    const reaped = [];
    for (const { name, pid, members } of groups) {
        log(c.dim(`reaping leftover ${name} (pgid ${pid}, ${members.length} process(es)) from an earlier run`));
        try {
            process.kill(-pid, 'SIGKILL');
            reaped.push(pid);
        } catch {
            /* already gone */
        }
    }
    // SIGKILL is asynchronous: wait for the groups to be gone (and their
    // ports released) before the port check runs.
    const deadline = Date.now() + STOP_GRACE_MS;
    const busy = async () =>
        reaped.some(pid => groupMembers(pid).length) ||
        (await Promise.all(Object.values(PORTS).map(portInUse))).some(Boolean);
    while (reaped.length && Date.now() < deadline && (await busy())) {
        await new Promise(r => setTimeout(r, 100));
    }
    rmSync(PIDS_FILE, { force: true });
}

/** The variable that overrides PORTS[name]: `djibbCom` → `E2E_DJIBB_COM_PORT`. */
export const portEnvVar = name => `E2E_${name.replace(/[A-Z]/g, m => '_' + m).toUpperCase()}_PORT`;

async function checkPorts() {
    for (const [name, p] of Object.entries(PORTS)) {
        if (OWNER_PORTS.has(p)) {
            throw new Error(`${name} port ${p} is one of the owner's dev ports; pick another (E2E_*_PORT)`);
        }
        if (await portInUse(p)) {
            throw new Error(
                `${name} port ${p} is already in use. Another e2e stack? ` + `Stop it, or set ${portEnvVar(name)}.`
            );
        }
    }
}

// ─── Generated config (throwaway, gitignored) ──────────────────────────────

export function stackUrls() {
    return {
        worker: `http://localhost:${PORTS.worker}`,
        djibbCom: `http://localhost:${PORTS.djibbCom}`,
        hush: `http://localhost:${PORTS.hush}`,
    };
}

function writeSecretFile(path, body) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body, { mode: 0o600 });
}

/** `KEY="value"` lines; JSON values go in single quotes (dotenv keeps them literal). */
const dotenv = vars =>
    Object.entries(vars)
        .map(([k, v]) => (v.startsWith('{') ? `${k}='${v}'` : `${k}="${v}"`))
        .join('\n') + '\n';

function writeWorkerConfig(urls) {
    const path = join(CONFIG_DIR, 'server-cf.env');
    writeSecretFile(
        path,
        '# Generated by scripts/e2e/stack.mjs for the isolated e2e stack. Throwaway.\n' +
            dotenv({
                // First entry is where djibb sends a signed-in browser
                // (pickFrontendOrigin); Hush must be listed exactly for the
                // connect ceremony and the service's Origin.
                AUTHORIZED_DOMAINS: `${urls.djibbCom};${urls.hush}`,
                API_ORIGIN: urls.worker,
                ENV: 'dev',
                EMAIL_FROM: 'e2e@localhost.invalid',
            })
    );
    return path;
}

function writeAppConfigs(urls, serviceToken) {
    const keyring = JSON.stringify({
        current: 'A',
        keys: { A: randomBytes(32).toString('base64url') },
    });
    const header = '# Generated by scripts/e2e/stack.mjs for the isolated e2e stack. Throwaway.\n';
    const djibbComDir = join(CONFIG_DIR, 'djibb-com');
    const hushDir = join(CONFIG_DIR, 'hush');
    writeSecretFile(join(djibbComDir, '.env'), header + dotenv({ VITE_DJIBB_ORIGIN: urls.worker }));
    writeSecretFile(
        join(hushDir, '.env'),
        header +
            dotenv({
                VITE_DJIBB_ORIGIN: urls.worker,
                DJIBB_SERVICE_TOKEN: serviceToken,
                HUSH_ID_KEYRING: keyring,
            })
    );
    return { djibbComDir, hushDir };
}

// ─── Child environment (allowlisted) ───────────────────────────────────────

/** Shell variables a child may inherit: enough to find tools and a home. */
const ENV_ALLOW = [/^PATH$/, /^HOME$/, /^TMPDIR$/, /^USER$/, /^LOGNAME$/, /^SHELL$/, /^LANG$/, /^LC_/, /^TERM$/, /^NODE_/, /^npm_/];
/**
 * Never inherited, even when allowlisted: anything that would override the
 * generated config (Vite and SvelteKit let process.env beat .env files;
 * wrangler reads CLOUDFLARE_* / WRANGLER_* itself).
 */
const ENV_DENY = [/^VITE_/, /^PUBLIC_/, /^DJIBB_/, /^HUSH_/, /^CLOUDFLARE_/, /^WRANGLER_/, /^CF_/];

/**
 * The inherited NODE_OPTIONS plus one flag that silences only Node's
 * DEP0205 deprecation warning, which every Node child here would otherwise
 * print. Other warnings still show. Added only on a Node that knows the
 * flag: an unknown flag in NODE_OPTIONS stops every child from starting.
 *
 * @param {string | undefined} inherited
 */
export const quietNodeOptions = inherited =>
    [inherited, process.allowedNodeEnvironmentFlags.has('--disable-warning') && '--disable-warning=DEP0205']
        .filter(Boolean)
        .join(' ');

/**
 * Set on every child on purpose (WRANGLER_* is otherwise denied):
 *   - WRANGLER_HIDE_BANNER: wrangler skips its "⛅️ wrangler x.y (update
 *     available …)" banner and the update check behind it.
 */
const QUIET = { WRANGLER_HIDE_BANNER: 'true' };

/**
 * The environment for every process the stack starts: the owner's shell,
 * filtered through ENV_ALLOW minus ENV_DENY, plus the QUIET switches and
 * the DEP0205 filter in NODE_OPTIONS, plus `extra` (where the harness's
 * own DJIBB_ENV_DIR goes).
 *
 * @param {Record<string, string>} [extra]
 */
export function childEnv(extra = {}) {
    /** @type {Record<string, string>} */
    const env = {};
    for (const [k, v] of Object.entries(process.env)) {
        if (v === undefined) continue;
        if (ENV_ALLOW.some(r => r.test(k)) && !ENV_DENY.some(r => r.test(k))) env[k] = v;
    }
    return {
        ...env,
        NODE_OPTIONS: quietNodeOptions(env.NODE_OPTIONS),
        ...QUIET,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        BROWSER: 'none',
        ...extra,
    };
}

// ─── One-shot setup steps ──────────────────────────────────────────────────

function runStep(label, cmd, args, opts = {}) {
    const res = spawnSync(cmd, args, {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: childEnv({ CI: '1' }),
        ...opts,
    });
    const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
    writeFileSync(join(LOG_DIR, `${label}.log`), out);
    if (res.status !== 0) {
        throw new Error(`${label} failed (exit ${res.status}); see .e2e/logs/${label}.log\n${tail(out)}`);
    }
    return res.stdout ?? '';
}

function applyMigrations() {
    runStep('migrations', join(BIN, 'wrangler'), [
        'd1', 'migrations', 'apply', 'djibb-auth', '--local', '--persist-to', STATE_DIR,
    ]);
}

/** Mint `a/hush`'s Bearer token into the isolated D1; returns the token. */
function mintServiceToken() {
    const out = runStep('seed-service', process.execPath, [
        'bin/seed-service.ts',
        '--account', 'a/hush', '--name', 'Hush',
        '--execute', '--local', '--persist-to', STATE_DIR,
    ]);
    // eslint-disable-next-line no-control-regex
    const plain = out.replace(/\x1b\[[0-9;]*m/g, '');
    const token = plain.match(/^\s+(c\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\s*$/m)?.[1];
    if (!token) throw new Error('seed-service printed no token; see .e2e/logs/seed-service.log');
    // The log keeps the SQL, not the token: it's a secret, even a throwaway one.
    writeFileSync(join(LOG_DIR, 'seed-service.log'), plain.replace(token, '<token redacted>'));
    return token;
}

// ─── Long-running processes ────────────────────────────────────────────────

const tail = (text, n = 30) => text.split('\n').slice(-n).join('\n');
const logTail = name => {
    try {
        return tail(readFileSync(join(LOG_DIR, `${name}.log`), 'utf8'));
    } catch {
        return '';
    }
};

/**
 * Spawn `cmd` as the leader of its own process group, output to
 * `.e2e/logs/<name>.log`.
 */
function launch(name, cmd, args, { cwd, env = {} }) {
    const fd = openSync(join(LOG_DIR, `${name}.log`), 'a');
    const child = spawn(cmd, args, {
        cwd,
        detached: true, // own process group: kill(-pid) reaches workerd/esbuild too
        stdio: ['ignore', fd, fd],
        env: childEnv(env),
    });
    closeSync(fd);
    child.name = name;
    child.start = startOf(child.pid);
    return child;
}

async function waitReady(child, url, check) {
    const deadline = Date.now() + READY_TIMEOUT_MS;
    let exited = null;
    child.once('exit', code => (exited = code ?? 'signal'));
    while (Date.now() < deadline) {
        if (exited !== null) {
            throw new Error(`${child.name} exited (${exited}) before it was ready:\n${logTail(child.name)}`);
        }
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (res.ok && (await check(res))) return;
        } catch {
            /* not up yet */
        }
        await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`${child.name} not ready at ${url} after ${READY_TIMEOUT_MS / 1000}s:\n${logTail(child.name)}`);
}

/**
 * Every suite signs in through the magic-link dev seam, which answers only
 * when the worker runs with ENV=dev and the caller's origin is allowlisted.
 * Prove both before any suite runs, so a config problem fails here, named,
 * rather than as a sign-in timeout three steps into a test.
 */
async function checkDevSeam(urls) {
    const res = await fetch(`${urls.worker}/auth/magic/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: urls.djibbCom },
        body: JSON.stringify({ email: `preflight-${Date.now()}@example.com`, _dev: true }),
        signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || typeof body?.landing_url !== 'string') {
        throw new Error(
            `the worker's magic-link dev seam is not answering (HTTP ${res.status}, body ${JSON.stringify(body)}). ` +
                `Is ENV=dev reaching it? See .e2e/config/server-cf.env and .e2e/logs/worker.log.`
        );
    }
    if (!body.landing_url.startsWith(`${urls.worker}/`)) {
        throw new Error(`dev seam landing_url ${body.landing_url} is not on ${urls.worker}: API_ORIGIN is wrong`);
    }
}

function killGroup(pid, signal) {
    try {
        process.kill(-pid, signal);
    } catch {
        /* already gone */
    }
}

function groupAlive(pid) {
    try {
        process.kill(-pid, 0);
        return true;
    } catch {
        return false;
    }
}

// ─── Start / stop ──────────────────────────────────────────────────────────

/**
 * Start the isolated stack and wait until every part answers.
 *
 * @returns {Promise<{ urls: ReturnType<typeof stackUrls>, stop: () => Promise<void> }>}
 */
export async function startStack() {
    mkdirSync(E2E_DIR, { recursive: true });
    await reapLeftovers();

    // Claim the stack before touching state, so a second start refuses
    // (reapLeftovers) instead of wiping state under this one.
    const children = [];
    const harness = { pid: process.pid, start: startOf(process.pid) };
    const record = () =>
        writeFileSync(
            PIDS_FILE,
            JSON.stringify({ harness, children: children.map(ch => ({ name: ch.name, pid: ch.pid, start: ch.start })) })
        );
    const release = () => {
        try {
            if (JSON.parse(readFileSync(PIDS_FILE, 'utf8')).harness?.pid === process.pid) rmSync(PIDS_FILE, { force: true });
        } catch {
            /* none, or not ours */
        }
    };
    record();
    // Last resort if the parent dies without awaiting stop(): synchronous kill.
    // (Ctrl-C during startup lands here: stop() was never reachable.)
    process.once('exit', () => {
        for (const ch of children) killGroup(ch.pid, 'SIGKILL');
        if (children.length) rmSync(STACK_FILE, { force: true });
        release();
    });

    try {
        await checkPorts();
    } catch (err) {
        release();
        throw err;
    }

    // Fresh every start: no state from an earlier run leaks into this one.
    for (const dir of [STATE_DIR, CONFIG_DIR, LOG_DIR]) rmSync(dir, { recursive: true, force: true });
    for (const dir of [STATE_DIR, CONFIG_DIR, LOG_DIR]) mkdirSync(dir, { recursive: true });

    const urls = stackUrls();
    const workerEnvFile = writeWorkerConfig(urls);

    let serviceToken;
    try {
        log('applying D1 migrations to .e2e/state');
        applyMigrations();
        log('minting the a/hush service token (local, isolated D1)');
        serviceToken = mintServiceToken();
    } catch (err) {
        release();
        throw err;
    }
    const { djibbComDir, hushDir } = writeAppConfigs(urls, serviceToken);

    const stop = async () => {
        const live = children.filter(ch => groupAlive(ch.pid));
        for (const ch of live) killGroup(ch.pid, 'SIGTERM');
        const deadline = Date.now() + STOP_GRACE_MS;
        while (live.some(ch => groupAlive(ch.pid)) && Date.now() < deadline) {
            await new Promise(r => setTimeout(r, 100));
        }
        for (const ch of live) if (groupAlive(ch.pid)) killGroup(ch.pid, 'SIGKILL');
        children.length = 0;
        rmSync(STACK_FILE, { force: true });
        release();
    };

    try {
        log(`starting djibb worker on ${urls.worker}`);
        const worker = launch(
            'worker',
            join(BIN, 'wrangler'),
            [
                'dev',
                '--port', String(PORTS.worker),
                '--inspector-port', String(PORTS.inspector),
                '--persist-to', STATE_DIR,
                // With --env-file, wrangler does not read .dev.vars at all.
                '--env-file', workerEnvFile,
                '--show-interactive-dev-session=false',
            ],
            { cwd: SERVER_DIR }
        );
        children.push(worker);
        record();

        const vite = (name, dir, envDir, p) =>
            launch(name, join(BIN, 'vite'), ['dev', '--port', String(p), '--strictPort'], {
                cwd: dir,
                env: { DJIBB_ENV_DIR: envDir },
            });
        log(`starting djibb.com on ${urls.djibbCom}`);
        const djibbCom = vite('djibb-com', DJIBB_COM_DIR, djibbComDir, PORTS.djibbCom);
        children.push(djibbCom);
        log(`starting Hush on ${urls.hush}`);
        const hush = vite('hush', HUSH_DIR, hushDir, PORTS.hush);
        children.push(hush);
        record();

        await Promise.all([
            waitReady(worker, `${urls.worker}/`, async res => (await res.text()).includes('hello, djibb')),
            // A page render, not just the port: it proves SSR compiled.
            waitReady(djibbCom, `${urls.djibbCom}/`, async () => true),
            waitReady(hush, `${urls.hush}/sign-in`, async res => (await res.text()).includes('Hush')),
        ]);
        await checkDevSeam(urls);
    } catch (err) {
        await stop();
        throw err;
    }

    writeFileSync(STACK_FILE, JSON.stringify({ urls, ports: PORTS, startedAt: new Date().toISOString() }, null, 2));
    return { urls, stop };
}

// ─── CLI: npm run e2e:stack ────────────────────────────────────────────────

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let stack;
    const shutdown = async code => {
        if (stack) {
            log('stopping the stack');
            await stack.stop();
        }
        process.exit(code);
    };
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => shutdown(0));
    try {
        stack = await startStack();
    } catch (err) {
        console.error(c.red(`\n${err.message}`));
        process.exit(1);
    }
    const { urls } = stack;
    console.log(
        `\n${c.green('e2e stack ready')}\n` +
            `  djibb worker  ${urls.worker}\n` +
            `  djibb.com     ${urls.djibbCom}\n` +
            `  Hush          ${urls.hush}\n` +
            c.dim(`  logs          .e2e/logs/   state .e2e/state/   urls .e2e/stack.json\n`) +
            c.dim(`  suites against this stack: npm run e2e:test   stop: Ctrl-C\n`)
    );
    await new Promise(() => {}); // until a signal
}
