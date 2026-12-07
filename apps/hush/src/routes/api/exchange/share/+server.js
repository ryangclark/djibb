// @ts-check
import { error } from '@sveltejs/kit';
import { requireCallerWithProof } from '$lib/server/caller.js';
import { checkLimit } from '$lib/server/rateLimit.js';
import { shareList } from '$lib/server/exchanges.js';
import { body, listId, respond, serviceContext } from '$lib/server/respond.js';

/**
 * Bring a shared list to an Exchange, or stop sharing it (S5, issue #133).
 * Body: `{ exchangeId, wishlistId }`, with `wishlistId: null` to stop.
 *
 * The caller's token is used for `whoIs` and, once, for the owner proof
 * on the list they link (Hush ADR 0003); it is never kept.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const input = await body(event.request);
	const exchangeId = listId(input.exchangeId);
	if (input.wishlistId !== null && typeof input.wishlistId !== 'string') {
		error(400, 'bad wishlistId');
	}
	const wishlistId =
		input.wishlistId === null ? null : listId(input.wishlistId, 'wishlistId');
	return respond('share', async () => {
		const ctx = serviceContext(event);
		const { accountId, proveRole } = await requireCallerWithProof(
			event.request,
			ctx.gateway
		);
		await checkLimit(ctx.limiter, 'share', accountId);
		return shareList(ctx, exchangeId, accountId, { wishlistId, proveRole });
	});
}
