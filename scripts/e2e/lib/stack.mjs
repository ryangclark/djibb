// The running stack's URLs, for suites and helpers.
import { readFileSync } from 'node:fs';
import { STACK_FILE } from '../stack.mjs';

/** @returns {{ urls: { worker: string, djibbCom: string, hush: string } }} */
export function stack() {
    return JSON.parse(readFileSync(STACK_FILE, 'utf8'));
}
