// @ts-check
import { requireCaller } from '$lib/server/caller.js';
import { redeemJoin } from '$lib/server/exchanges.js';
import { body, respond, serviceContext } from '$lib/server/respond.js';

/**
 * Redeem a join link for the signed-in caller: bind them to its slot and
 * make them a `viewer` on the Exchange (ADR 0002 GH #112, #117). The code
 * comes in the body and is never logged.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const { code } = await body(event.request);
	return respond('join', async () => {
		const ctx = serviceContext(event);
		const caller = await requireCaller(event.request, ctx.gateway);
		return redeemJoin(ctx, code, caller);
	});
}
