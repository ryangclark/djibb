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
	return (await identify(request, gateway)).accountId;
}

/**
 * @param {Request} request
 * @param {Pick<import('./djibb/gateway.js').DjibbGateway, 'whoIs'>} gateway
 */
async function identify(request, gateway) {
	const token = bearerFrom(request);
	if (!token) error(401, 'sign in to Hush first');
	const accountId = await gateway.whoIs(token);
	if (!accountId) error(401, 'your sign-in has expired');
	return { token, accountId };
}

/**
 * The calling account, plus the one other use of their token that Hush ADR
 * 0003 allows: proving their role on a list they link (§Owner proof).
 * `proveList` reads that list once with the caller's token and answers
 * their role, its owner and its description (never its items). The token
 * lives in the closure for this request and is never stored, logged or
 * returned.
 *
 * @param {Request} request
 * @param {Pick<import('./djibb/gateway.js').DjibbGateway, 'whoIs' | 'callerView'>} gateway
 * @returns {Promise<{ accountId: string, proveList: (listId: string) => Promise<import('./djibb/gateway.js').CallerView | null> }>}
 */
export async function requireCallerWithProof(request, gateway) {
	const { token, accountId } = await identify(request, gateway);
	return {
		accountId,
		proveList: (listId) => gateway.callerView(token, accountId, listId)
	};
}
