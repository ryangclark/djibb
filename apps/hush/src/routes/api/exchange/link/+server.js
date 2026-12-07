// @ts-check
import { requireCaller } from '$lib/server/caller.js';
import { checkLimit } from '$lib/server/rateLimit.js';
import { linkForSlot } from '$lib/server/exchanges.js';
import {
	body,
	itemId,
	listId,
	respond,
	serviceContext
} from '$lib/server/respond.js';

/**
 * A slot's join link, for the Organizer or a co-organizer (ADR 0002 GH
 * #117): the same link every time ("copy again") until it is used, or a
 * new one with `reissue: true`, which kills the old one. Answers the code,
 * never logs it.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const input = await body(event.request);
	const exchangeId = listId(input.exchangeId);
	const slotId = itemId(input.slotId);
	const reissue = input.reissue === true;
	return respond('link', async () => {
		const ctx = serviceContext(event);
		const caller = await requireCaller(event.request, ctx.gateway);
		// Reissuing is the one write a person can repeat at will: tighter.
		await checkLimit(ctx.limiter, reissue ? 'reissue' : 'link', caller);
		return linkForSlot(ctx, exchangeId, slotId, caller, { reissue });
	});
}
