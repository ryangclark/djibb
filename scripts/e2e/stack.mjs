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

const OWNER_PORTS = new Set([8787, 5173, 5174, 9229]);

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
function portInUse(p) {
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

function isAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** The command line of `pid`, or '' if it's gone. */
function commandOf(pid) {
    try {
        return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], {
            encoding: 'utf8',
        }).trim();
    } catch {
        return '';
    }
}

/**
 * Kill process groups a crashed earlier run left behind. Only groups this
 * harness recorded, and only if the leader still looks like ours (a reused
 * pid belonging to something else is left alone).
 */
function reapLeftovers() {
    if (!existsSync(PIDS_FILE)) return;
    let recorded = [];
    try {
        recorded = JSON.parse(readFileSync(PIDS_FILE, 'utf8'));
    } catch {
        /* unreadable: nothing to reap */
    }
    for (const { name, pid } of recorded) {
        if (!isAlive(pid)) continue;
        const cmd = commandOf(pid);
        if (!/wrangler|vite|workerd|node/.test(cmd)) continue;
        log(c.dim(`reaping leftover ${name} (pgid ${pid}) from an earlier run`));
        try {
            process.kill(-pid, 'SIGKILL');
        } catch {
            /* already gone */
        }
    }
    rmSync(PIDS_FILE, { force: true });
}

async function checkPorts() {
    for (const [name, p] of Object.entries(PORTS)) {
        if (OWNER_PORTS.has(p)) {
            throw new Error(`${name} port ${p} is one of the owner's dev ports; pick another (E2E_*_PORT)`);
        }
        if (await portInUse(p)) {
            throw new Error(
                `${name} port ${p} is already in use. Another e2e stack? ` +
                    `Stop it, or set E2E_${name.replace(/[A-Z]/g, m => '_' + m).toUpperCase()}_PORT.`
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

// ─── One-shot setup steps ──────────────────────────────────────────────────

function runStep(label, cmd, args, opts = {}) {
    const res = spawnSync(cmd, args, {
        cwd: SERVER_DIR,
        encoding: 'utf8',
        env: { ...process.env, CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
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
        env: { ...process.env, BROWSER: 'none', FORCE_COLOR: '0', ...env },
    });
    closeSync(fd);
    child.name = name;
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
    reapLeftovers();
    await checkPorts();

    // Fresh every start: no state from an earlier run leaks into this one.
    for (const dir of [STATE_DIR, CONFIG_DIR, LOG_DIR]) rmSync(dir, { recursive: true, force: true });
    for (const dir of [STATE_DIR, CONFIG_DIR, LOG_DIR]) mkdirSync(dir, { recursive: true });

    const urls = stackUrls();
    const workerEnvFile = writeWorkerConfig(urls);

    log('applying D1 migrations to .e2e/state');
    applyMigrations();
    log('minting the a/hush service token (local, isolated D1)');
    const serviceToken = mintServiceToken();
    const { djibbComDir, hushDir } = writeAppConfigs(urls, serviceToken);

    const children = [];
    const stop = async () => {
        const live = children.filter(ch => groupAlive(ch.pid));
        for (const ch of live) killGroup(ch.pid, 'SIGTERM');
        const deadline = Date.now() + STOP_GRACE_MS;
        while (live.some(ch => groupAlive(ch.pid)) && Date.now() < deadline) {
            await new Promise(r => setTimeout(r, 100));
        }
        for (const ch of live) if (groupAlive(ch.pid)) killGroup(ch.pid, 'SIGKILL');
        children.length = 0;
        rmSync(PIDS_FILE, { force: true });
        rmSync(STACK_FILE, { force: true });
    };
    // Last resort if the parent dies without awaiting stop(): synchronous kill.
    // (Ctrl-C during startup lands here: stop() was never reachable.)
    process.once('exit', () => {
        if (!children.length) return;
        for (const ch of children) killGroup(ch.pid, 'SIGKILL');
        rmSync(PIDS_FILE, { force: true });
        rmSync(STACK_FILE, { force: true });
    });
    const record = () =>
        writeFileSync(PIDS_FILE, JSON.stringify(children.map(ch => ({ name: ch.name, pid: ch.pid }))));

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
