import { describe, it, expect } from 'vitest';
import { HushServiceClient, HushServiceError } from './HushServiceClient.js';

/** @param {Response} response */
function clientReturning(response, calls = /** @type {any[]} */ ([])) {
	return new HushServiceClient({
		getToken: () => 'tok',
		baseUrl: 'https://hush.gifts',
		fetch: async (...args) => {
			calls.push(args);
			return response;
		}
	});
}

describe('HushServiceClient.request', () => {
	it('parses a JSON body and sends the caller token', async () => {
		/** @type {any[]} */
		const calls = [];
		const client = clientReturning(Response.json({ ok: true }), calls);
		expect(await client.request('POST', '/api/x', { a: 1 })).toEqual({ ok: true });
		const [url, init] = calls[0];
		expect(url).toBe('https://hush.gifts/api/x');
		expect(init.headers.Authorization).toBe('Bearer tok');
		expect(init.body).toBe('{"a":1}');
	});

	it('returns undefined for a 204', async () => {
		const client = clientReturning(new Response(null, { status: 204 }));
		expect(await client.request('POST', '/api/x')).toBeUndefined();
	});

	it('returns undefined for a 200 with an empty body', async () => {
		const client = clientReturning(new Response('', { status: 200 }));
		expect(await client.request('GET', '/api/x')).toBeUndefined();
	});

	it('a body that is not JSON is a typed HushServiceError, not a SyntaxError', async () => {
		const client = clientReturning(new Response('<html>oops', { status: 200 }));
		await expect(client.request('GET', '/api/x')).rejects.toMatchObject({
			name: 'HushServiceError',
			status: 200,
			message: 'invalid JSON'
		});
	});

	it('throws HushServiceError with the status on failure', async () => {
		const client = clientReturning(new Response('nope', { status: 403 }));
		await expect(client.request('GET', '/api/x')).rejects.toMatchObject({
			name: 'HushServiceError',
			status: 403
		});
		expect(HushServiceError).toBeTypeOf('function');
	});
});
