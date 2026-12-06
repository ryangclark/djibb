// @ts-check
/**
 * Caller identity for the service's routes (Hush ADR 0002 §Caller identity).
 *
 * The client sends its user's djibb token as `Authorization: Bearer`. The
 * service uses it for one `GET /auth/session` (`gateway.whoIs`) and then
 * drops it: the token is never stored, logged or passed on (never-do #7).
 * What the caller may do is decided afterwards by reading djibb with the
 * service's own token, never the caller's.
 */

import { error } from '@sveltejs/kit';

/**
 * The Bearer token on a request, or `null`.
 *
 * @param {Request} request
 */
export function bearerFrom(request) {
	const header = request.headers.get('authorization') ?? '';
	const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
	return match ? match[1] : null;
}

/**
 * The calling account, or a 401. Only the account id leaves this function.
 *
 * @param {Request} request
 * @param {Pick<import('./djibb/gateway.js').DjibbGateway, 'whoIs'>} gateway
 * @returns {Promise<string>}
 */
export async function requireCaller(request, gateway) {
	const token = bearerFrom(request);
	if (!token) error(401, 'sign in to Hush first');
	const accountId = await gateway.whoIs(token);
	if (!accountId) error(401, 'your sign-in has expired');
	return accountId;
}
