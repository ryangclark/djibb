// @ts-check
import { error } from '@sveltejs/kit';
import { requireCallerWithProof } from '$lib/server/caller.js';
import { checkLimit } from '$lib/server/rateLimit.js';
import { seeClaims } from '$lib/server/exchanges.js';
import { body, listId, respond, serviceContext } from '$lib/server/respond.js';

/**
 * "Show me what's claimed" (GH #204): an owner or admin of a list someone
 * brings to this Exchange asks to see its claims, or stops.
 * Body: `{ exchangeId, wishlistId, on }`.
 *
 * The caller's token is used for `whoIs` and, to turn it on, once for the
 * proof that they hold `owner` or `admin` on the list; it is never kept.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const input = await body(event.request);
	const exchangeId = listId(input.exchangeId);
	const wishlistId = listId(input.wishlistId, 'wishlistId');
	if (typeof input.on !== 'boolean') error(400, 'bad on');
	const on = input.on;
	return respond('see-claims', async () => {
		const ctx = serviceContext(event);
		const { accountId, proveList } = await requireCallerWithProof(
			event.request,
			ctx.gateway
		);
		await checkLimit(ctx.limiter, 'see-claims', accountId);
		return seeClaims(ctx, exchangeId, accountId, { wishlistId, on, proveList });
	});
}
