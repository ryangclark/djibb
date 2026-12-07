// @ts-check
import { previewJoin } from '$lib/server/exchanges.js';
import { checkLimit } from '$lib/server/rateLimit.js';
import { body, respond, serviceContext } from '$lib/server/respond.js';

/**
 * What a join link's page shows before sign-in (ADR 0002 GH #117): the
 * Exchange's name, its Organizer, its date and the slot, and nothing else.
 * No sign-in needed; the code is the proof. The code comes in the body
 * (the page reads it from the URL fragment), never the URL, and is never
 * logged.
 *
 * @type {import('./$types').RequestHandler}
 */
export async function POST(event) {
	const { code } = await body(event.request);
	return respond('join preview', async () => {
		const ctx = serviceContext(event);
		// No sign-in here, so the budget is per client address.
		await checkLimit(ctx.limiter, 'preview', event.getClientAddress());
		return previewJoin(ctx, code);
	});
}
