import {
    env,
    createExecutionContext,
    waitOnExecutionContext,
} from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

import {
    ACTIVE_ACCOUNT_HEADER,
    PUSH_OUTCOMES_HEADER,
} from '@djibb/protocol/websocket/constants';
import worker from '../src/index';

// GH #102 / #128: `@djibb/client` sends `X-Djibb-Active-Account`
// (transport.js) and `X-Djibb-Push-Outcomes` (oneshot.js) as *request*
// headers. A cross-origin browser (djibb.com → api.djibb.com, hush.gifts →
// api.djibb.com) preflights them, and the preflight must list both or the
// browser refuses the real request.
//
// `AUTHORIZED_DOMAINS` in the test pool is `http://localhost:5173`
// (vitest.config.ts), so that's the allowlisted Origin here.
const ALLOWED_ORIGIN = 'http://localhost:5173';

async function preflight(path: string, requestHeaders: string[]) {
    const request = new Request(`https://api.djibb.com${path}`, {
        method: 'OPTIONS',
        headers: {
            Origin: ALLOWED_ORIGIN,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': requestHeaders.join(', '),
        },
    });
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, env, ctx);
    await waitOnExecutionContext(ctx);
    return response;
}

function allowedHeaders(response: Response): string[] {
    return (response.headers.get('Access-Control-Allow-Headers') ?? '')
        .split(',')
        .map(h => h.trim().toLowerCase())
        .filter(Boolean);
}

describe('CORS preflight', () => {
    it('allows the djibb client request headers on /list/push', async () => {
        const response = await preflight('/list/push', [
            'authorization',
            'content-type',
            'x-djibb-active-account',
            'x-djibb-push-outcomes',
        ]);

        expect(response.status).toBe(204);
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe(
            ALLOWED_ORIGIN
        );
        expect(response.headers.get('Access-Control-Allow-Credentials')).toBe(
            'true'
        );
        const allowed = allowedHeaders(response);
        expect(allowed).toEqual(
            expect.arrayContaining([
                'authorization',
                'content-type',
                'x-replicache-requestid',
                ACTIVE_ACCOUNT_HEADER.toLowerCase(),
                PUSH_OUTCOMES_HEADER.toLowerCase(),
            ])
        );
    });

    it('allows X-Djibb-Active-Account on account/catalog routes', async () => {
        const response = await preflight('/entities', [
            'x-djibb-active-account',
        ]);

        expect(response.status).toBe(204);
        expect(allowedHeaders(response)).toContain('x-djibb-active-account');
    });

    it('does not grant credentials to an origin outside AUTHORIZED_DOMAINS', async () => {
        const request = new Request('https://api.djibb.com/list/push', {
            method: 'OPTIONS',
            headers: {
                Origin: 'https://evil.example',
                'Access-Control-Request-Method': 'POST',
                'Access-Control-Request-Headers': 'x-djibb-active-account',
            },
        });
        const ctx = createExecutionContext();
        const response = await worker.fetch(request, env, ctx);
        await waitOnExecutionContext(ctx);

        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(
            response.headers.get('Access-Control-Allow-Credentials')
        ).toBeNull();
    });

    it('refuses a real state-changing request from a disallowed origin (CSRF)', async () => {
        // The preflight answer above only stops a *browser*. The real
        // defence is the CSRF gate: a non-GET whose Origin isn't in
        // AUTHORIZED_DOMAINS is a 403 before any route runs.
        const request = new Request('https://api.djibb.com/list/push?id=l/x', {
            method: 'POST',
            headers: {
                Origin: 'https://evil.example',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({}),
        });
        const ctx = createExecutionContext();
        const response = await worker.fetch(request, env, ctx);
        await waitOnExecutionContext(ctx);

        expect(response.status).toBe(403);
    });
});

describe('CORS response headers', () => {
    it('exposes Retry-After to a cross-origin reader', async () => {
        // djibb.com reads `Retry-After` off rate-limited responses
        // (lib/api/magicLink.js). Cross-origin, a browser hides every
        // response header that isn't CORS-safelisted or exposed.
        const request = new Request('https://api.djibb.com/', {
            headers: { Origin: ALLOWED_ORIGIN },
        });
        const ctx = createExecutionContext();
        const response = await worker.fetch(request, env, ctx);
        await waitOnExecutionContext(ctx);

        const exposed = (
            response.headers.get('Access-Control-Expose-Headers') ?? ''
        )
            .split(',')
            .map(h => h.trim().toLowerCase());
        expect(exposed).toContain('retry-after');
    });
});
