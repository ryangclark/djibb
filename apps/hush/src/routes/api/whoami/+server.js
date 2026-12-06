// @ts-check
import { json } from '@sveltejs/kit';
import { requireCaller } from '$lib/server/caller.js';
import { serviceGateway } from '$lib/server/service.js';

/**
 * Who the caller is, as the service sees it (issue #130). A smoke test of
 * caller identity: the token is used once for `GET /auth/session` and
 * dropped, and only the account id comes back.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function GET(event) {
	const accountId = await requireCaller(event.request, serviceGateway(event));
	return json({ accountId }, { headers: { 'Cache-Control': 'no-store' } });
}
