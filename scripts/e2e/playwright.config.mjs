// Playwright config for the agent e2e suites (docs/agents/local-e2e.md).
// The stack is started by run.mjs (npm run e2e) or stack.mjs
// (npm run e2e:stack); this config only reads its URLs from .e2e/stack.json.
import { defineConfig } from '@playwright/test';
import { join } from 'node:path';
import { browserOptions } from './doctor.mjs';
import { E2E_DIR } from './stack.mjs';

export default defineConfig({
    testDir: 'suites',
    testMatch: /.+\.spec\.mjs$/,
    globalSetup: './lib/globalSetup.mjs',
    outputDir: join(E2E_DIR, 'artifacts', 'test-results'),
    reporter: [
        ['list'],
        ['html', { outputFolder: join(E2E_DIR, 'artifacts', 'report'), open: 'never' }],
    ],
    // One stack, shared D1: suites run one at a time.
    workers: 1,
    fullyParallel: false,
    retries: 0,
    timeout: 120_000,
    expect: { timeout: 15_000 },
    use: {
        // Playwright's own Chromium (npm run e2e:install) by default;
        // E2E_BROWSER_CHANNEL=chrome opts into installed Google Chrome.
        // E2E_HEADED=1 shows the browsers. Shared with e2e:doctor's check.
        ...browserOptions(),
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
        actionTimeout: 15_000,
        navigationTimeout: 30_000,
    },
});
