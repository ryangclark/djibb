// @ts-check
import { requireCaller } from '$lib/server/caller.js';
import { bindSelf } from '$lib/server/exchanges.js';
import {
	body,
	itemId,
	listId,
	respond,
	serviceContext
} from '$lib/server/respond.js';

/**
 * "That's me": the Organizer or a co-organizer takes a slot themselves,
 * without a join link.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const input = await body(event.request);
	const exchangeId = listId(input.exchangeId);
	const slotId = itemId(input.slotId);
	return respond('bind-me', async () => {
		const ctx = serviceContext(event);
		const caller = await requireCaller(event.request, ctx.gateway);
		return bindSelf(ctx, exchangeId, slotId, caller);
	});
}
