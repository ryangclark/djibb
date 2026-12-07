// @ts-check
import { requireCaller } from '$lib/server/caller.js';
import { checkLimit } from '$lib/server/rateLimit.js';
import { reconcileExchange } from '$lib/server/exchanges.js';
import { body, listId, respond, serviceContext } from '$lib/server/respond.js';

/**
 * Reconcile an Exchange and say what the caller may know about it (S4,
 * issue #132). Any participant or co-organizer may call it.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const { exchangeId } = await body(event.request);
	const id = listId(exchangeId);
	return respond('reconcile', async () => {
		const ctx = serviceContext(event);
		const caller = await requireCaller(event.request, ctx.gateway);
		await checkLimit(ctx.limiter, 'reconcile', caller);
		return reconcileExchange(ctx, id, caller);
	});
}
