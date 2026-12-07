// @ts-check
/**
 * The shared shape of the service's JSON routes: read a JSON body, run one
 * call, answer JSON. A `Refusal` becomes its status with
 * `{ error: <reason>, ...detail }`; anything else is logged by name and
 * code only and answered as a plain 502.
 *
 * Never log the request, its headers, its cookies or its body: the body
 * of a join call is a join code.
 */

import { error, isHttpError, json } from '@sveltejs/kit';
import { Refusal } from './exchanges.js';
import { serviceGateway, serviceIds } from './service.js';
import { noLimits } from './rateLimit.js';

const NO_STORE = { 'Cache-Control': 'no-store' };

const LIST_ID = /^l\/[A-Za-z0-9_-]{21}$/;
const ITEM_ID = /^i\/[A-Za-z0-9_-]{21}$/;

/**
 * The request's JSON body as an object, or a 400.
 *
 * @param {Request} request
 * @returns {Promise<Record<string, unknown>>}
 */
export async function body(request) {
	let parsed;
	try {
		parsed = await request.json();
	} catch {
		error(400, 'expected a JSON body');
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		error(400, 'expected a JSON object');
	}
	return parsed;
}

/**
 * @param {unknown} v
 * @param {string} [field] Named in the 400.
 */
export function listId(v, field = 'exchangeId') {
	if (typeof v !== 'string' || !LIST_ID.test(v)) error(400, `bad ${field}`);
	return v;
}

/**
 * @param {unknown} v
 * @param {string} [field] Named in the 400.
 */
export function itemId(v, field = 'slotId') {
	if (typeof v !== 'string' || !ITEM_ID.test(v)) error(400, `bad ${field}`);
	return v;
}

/**
 * The service's context for one request.
 *
 * @param {{ url: URL }} event
 * @returns {import('./exchanges.js').ServiceContext & { limiter: import('./rateLimit.js').Limiter }}
 */
export function serviceContext(event) {
	return {
		gateway: serviceGateway(event),
		ids: serviceIds(),
		// Not enforced yet: the production mechanism is a follow-up.
		limiter: noLimits
	};
}

/**
 * Name and code of an unexpected failure: never its cause chain, which can
 * hold request details.
 *
 * @param {unknown} err
 */
function describe(err) {
	if (!(err instanceof Error)) return String(err);
	const e =
		/** @type {Error & { code?: unknown, failure?: { code?: unknown, message?: string } }} */ (
			err
		);
	const code = e.failure?.code ?? e.code;
	return `${e.name}${code ? ` (${code})` : ''}: ${e.failure?.message ?? e.message}`;
}

/**
 * @param {string} route For the log line.
 * @param {() => Promise<unknown>} call
 */
export async function respond(route, call) {
	try {
		return json(await call(), { headers: NO_STORE });
	} catch (err) {
		if (err instanceof Refusal) {
			return json(
				{ error: err.reason, ...(err.detail ?? {}) },
				{ status: err.status, headers: NO_STORE }
			);
		}
		if (isHttpError(err)) throw err;
		console.error(`hush service ${route} failed:`, describe(err));
		return json({ error: 'service' }, { status: 502, headers: NO_STORE });
	}
}
