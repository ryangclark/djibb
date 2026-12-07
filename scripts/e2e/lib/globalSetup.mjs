// Refuse to run without a live e2e stack, with a message that says how to get one.
import { existsSync } from 'node:fs';
import { STACK_FILE } from '../stack.mjs';
import { stack } from './stack.mjs';

export default async function globalSetup() {
    if (!existsSync(STACK_FILE)) {
        throw new Error('No e2e stack running. Use `npm run e2e` (starts one), or `npm run e2e:stack` in another shell first.');
    }
    const { urls } = stack();
    const res = await fetch(`${urls.worker}/`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (!res?.ok) throw new Error(`.e2e/stack.json is stale: no worker at ${urls.worker}. Restart the stack.`);
}
