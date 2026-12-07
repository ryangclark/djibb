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
		expect(await client.request('POST', '/api/x', { a: 1 })).toEqual({
			ok: true
		});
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

describe('HushServiceClient refusals and Exchange calls', () => {
	it("carries the service's refusal reason and detail", async () => {
		const client = clientReturning(
			Response.json({ error: 'elsewhere', slot: 'Aunt May' }, { status: 409 })
		);
		await expect(client.join('code')).rejects.toMatchObject({
			name: 'HushServiceError',
			status: 409,
			reason: 'elsewhere',
			detail: { slot: 'Aunt May' }
		});
	});

	it('has no reason for a failure that is not a refusal', async () => {
		const client = clientReturning(new Response('nope', { status: 500 }));
		await expect(client.request('GET', '/api/x')).rejects.toMatchObject({
			reason: null
		});
	});

	it('sends each call to its route with its body', async () => {
		/** @type {any[]} */
		const calls = [];
		const respond = () => Response.json({});
		const client = new HushServiceClient({
			getToken: () => 'tok',
			baseUrl: 'https://hush.gifts',
			fetch: async (...args) => {
				calls.push(args);
				return respond();
			}
		});
		await client.reconcile('l/x');
		await client.link('l/x', 'i/s', { reissue: true });
		await client.bindMe('l/x', 'i/s');
		await client.previewJoin('c');
		await client.join('c');
		await client.share('l/x', 'l/w');
		await client.share('l/x', null);
		await client.seeClaims('l/x', 'l/w', true);
		expect(
			calls.map(([url, init]) => [
				String(url).replace('https://hush.gifts', ''),
				init.body
			])
		).toEqual([
			['/api/exchange/reconcile', '{"exchangeId":"l/x"}'],
			[
				'/api/exchange/link',
				'{"exchangeId":"l/x","slotId":"i/s","reissue":true}'
			],
			['/api/exchange/bind-me', '{"exchangeId":"l/x","slotId":"i/s"}'],
			['/api/join/preview', '{"code":"c"}'],
			['/api/join', '{"code":"c"}'],
			['/api/exchange/share', '{"exchangeId":"l/x","wishlistId":"l/w"}'],
			['/api/exchange/share', '{"exchangeId":"l/x","wishlistId":null}'],
			[
				'/api/exchange/see-claims',
				'{"exchangeId":"l/x","wishlistId":"l/w","on":true}'
			]
		]);
	});
});
