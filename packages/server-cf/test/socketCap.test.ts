/**
 * Per-entity open-socket cap (GH #211 review). The per-IP socket bucket
 * (`RL_ANON_SOCKET`) bounds handshake RATE, not how many hibernated sockets
 * pile up on one DO. Every poke fans out to all of them, so a single DO
 * (e.g. the homepage Contributed List) caps its open sockets and answers
 * 503 past the cap rather than accepting without bound.
 */
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

import {
    DjibbList,
    MAX_OPEN_SOCKETS_PER_ENTITY,
} from '../src/list/durable_object';
import { newId } from '@djibb/protocol/id';

function upgrade(stub: DurableObjectStub<DjibbList>, listId: string) {
    return stub.fetch(`https://djibb.dev/list/websocket?l=${listId}`, {
        headers: {
            Upgrade: 'websocket',
            Connection: 'Upgrade',
            'Sec-WebSocket-Key': btoa('xxxxxxxxxxxxxxxx'),
            'Sec-WebSocket-Version': '13',
        },
    });
}

describe('per-entity open-socket cap', () => {
    it('accepts up to the cap, then refuses with 503 + Retry-After', async () => {
        const listId = newId('list');
        const stub = env.DJIBB_LIST.get(
            env.DJIBB_LIST.idFromName(listId),
        ) as DurableObjectStub<DjibbList>;

        // Hold the client ends open: a dropped end closes its socket.
        const held: WebSocket[] = [];
        for (let i = 0; i < MAX_OPEN_SOCKETS_PER_ENTITY; i++) {
            const res = await upgrade(stub, listId);
            expect(res.status).toBe(101);
            res.webSocket!.accept();
            held.push(res.webSocket!);
        }

        const over = await upgrade(stub, listId);
        expect(over.status).toBe(503);
        expect(over.headers.get('Retry-After')).toBeTruthy();

        const open = await runInDurableObject(stub, async instance =>
            // @ts-expect-error — protected ctx is fine in tests
            instance.ctx.getWebSockets().length,
        );
        expect(open).toBe(MAX_OPEN_SOCKETS_PER_ENTITY);

        for (const ws of held) ws.close(1000, 'test done');
    });
});
