// @ts-check
import { requireCaller } from '$lib/server/caller.js';
import { checkLimit } from '$lib/server/rateLimit.js';
import { signClaim } from '$lib/server/exchanges.js';
import {
	body,
	itemId,
	listId,
	respond,
	serviceContext
} from '$lib/server/respond.js';

/**
 * Sign the caller's own claim now (S7, GH #114): a named claim's
 * `Signed:` line, written by the service after it checks in Claims(W)'s
 * audit log that the caller wrote the row. Body: `{ wishlistId, claimId }`.
 *
 * Claiming never waits on this: the claim is the giver's own djibb write.
 * If this call fails, the claim stays anonymous until the next reconcile
 * signs it.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const input = await body(event.request);
	const wishlistId = listId(input.wishlistId, 'wishlistId');
	const claimId = itemId(input.claimId, 'claimId');
	return respond('sign', async () => {
		const ctx = serviceContext(event);
		const caller = await requireCaller(event.request, ctx.gateway);
		await checkLimit(ctx.limiter, 'sign', caller);
		return signClaim(ctx, caller, { wishlistId, claimId });
	});
}
