#!/usr/bin/env node
/**
 * `npm run e2e [-- <playwright args>]`: start the isolated stack, run the
 * suites, tear the stack down (on pass, fail or Ctrl-C), exit with
 * Playwright's code. Extra args go to `playwright test`, e.g.
 * `npm run e2e -- hush-s4` or `npm run e2e -- --headed`. Runs the
 * e2e:doctor checks first and refuses to start if any fails.
 * See docs/agents/local-e2e.md.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { runDoctor } from './doctor.mjs';
import { ROOT, quietNodeOptions, startStack } from './stack.mjs';

let stack;
let child;
let stopping = false;

async function finish(code) {
    if (stopping) return;
    stopping = true;
    if (child && child.exitCode === null) child.kill('SIGTERM');
    if (stack) {
        console.log('\x1b[36m[e2e]\x1b[0m stopping the stack');
        await stack.stop();
    }
    if (code !== 0 && code !== 130) {
        console.log('\x1b[36m[e2e]\x1b[0m failure artifacts: .e2e/artifacts/ (traces, screenshots; report: npx playwright show-report .e2e/artifacts/report)');
        console.log('\x1b[36m[e2e]\x1b[0m server logs: .e2e/logs/ (worker.log, hush.log, djibb-com.log)');
    }
    process.exit(code);
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => finish(130));
process.on('uncaughtException', err => {
    console.error(err);
    finish(1);
});

// `npm run e2e -- --headed` launches full Chromium, not the headless shell:
// tell the doctor (and the config, via the env) so it checks that one.
if (process.argv.includes('--headed')) process.env.E2E_HEADED = '1';

// Fail up front, with a fix per problem, rather than mid-run. The trial
// migration is skipped: the stack's first step applies them anyway.
if (!(await runDoctor({ only: ['deps', 'wrangler', 'browser', 'ports'] }))) {
    console.error('\x1b[31m[e2e] not starting: fix the FAIL lines above (npm run e2e:doctor re-checks).\x1b[0m');
    process.exit(1);
}

try {
    stack = await startStack();
} catch (err) {
    console.error(`\x1b[31m${err.message}\x1b[0m`);
    process.exit(1);
}
console.log(`\x1b[36m[e2e]\x1b[0m stack ready: worker ${stack.urls.worker}, djibb.com ${stack.urls.djibbCom}, Hush ${stack.urls.hush}`);

child = spawn(
    join(ROOT, 'node_modules/.bin/playwright'),
    ['test', '-c', join(ROOT, 'scripts/e2e/playwright.config.mjs'), ...process.argv.slice(2)],
    { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: quietNodeOptions(process.env.NODE_OPTIONS) } }
);
child.on('exit', code => finish(code ?? 1));
