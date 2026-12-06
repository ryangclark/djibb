// @ts-check

/**
 * How long a 429 from `/auth/magic/request` says to wait. The JSON body's
 * `retry_after_seconds` wins; otherwise the `Retry-After` header, whether
 * or not the body parsed; otherwise a minute.
 *
 * @param {{ bodyText: string, headers: Headers }} err
 * @returns {number} seconds
 */
export function retryAfterSeconds(err) {
	try {
		const body = JSON.parse(err.bodyText);
		if (typeof body?.retry_after_seconds === 'number') return body.retry_after_seconds;
	} catch {
		// Not JSON: fall through to the header.
	}
	const header = Number.parseInt(err.headers.get('Retry-After') ?? '', 10);
	return Number.isFinite(header) ? header : 60;
}
