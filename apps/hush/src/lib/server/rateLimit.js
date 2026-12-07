// @ts-check
/**
 * The rate-limit seam for the service's routes. djibb rate-limits by
 * principal, so every Hush service write shares `a/hush`'s budget: without
 * a limit here, one person looping "Make a new link" or "This is me" could
 * starve everyone else's joins.
 *
 * Each route calls `checkLimit(limiter, rule, key)` with its rule and key:
 * the caller's account for signed-in calls, the client address for the
 * join preview (which needs no sign-in). `LIMITS` says what each rule
 * allows, with reissue tighter than the rest.
 *
 * **Not enforced yet.** The production mechanism is a follow-up decision
 * (a Rate Limiting binding, WAF rules on hush.gifts, or a counter), so the
 * default limiter, `noLimits`, lets everything through. A real limiter only
 * has to implement `Limiter`.
 *
 * Keys are account ids or addresses: never logged here.
 */

import { Refusal } from './exchanges.js';

/**
 * Each rule's budget: `limit` calls per `periodSeconds`, per `key`.
 *
 * - Signed-in calls are keyed by account.
 * - `reissue` ("Make a new link") is the one write a person can repeat at
 *   will, so it gets the tightest budget.
 * - `preview` needs no sign-in, so it is keyed by client address.
 */
export const LIMITS = /** @type {const} */ ({
	reconcile: { by: 'account', limit: 60, periodSeconds: 60 },
	link: { by: 'account', limit: 30, periodSeconds: 60 },
	'bind-me': { by: 'account', limit: 10, periodSeconds: 60 },
	join: { by: 'account', limit: 10, periodSeconds: 60 },
	reissue: { by: 'account', limit: 5, periodSeconds: 60 },
	// Linking a list writes the roster and one role per participant.
	share: { by: 'account', limit: 10, periodSeconds: 60 },
	// Opting in or out of seeing a list's claims: a roster write, an owner
	// proof and a few Claims roles (GH #204). Like `share`.
	'see-claims': { by: 'account', limit: 10, periodSeconds: 60 },
	// Signing your own claim (S7): one Claims read, its log, a write or two.
	// The client retries a few times while its claim reaches djibb.
	sign: { by: 'account', limit: 30, periodSeconds: 60 },
	preview: { by: 'address', limit: 30, periodSeconds: 60 }
});

/** @typedef {keyof typeof LIMITS} LimitRule */

/**
 * Whatever enforces the limits. `allow` answers whether one more call under
 * `rule` from `key` fits its budget (`LIMITS[rule]`).
 *
 * @typedef {{ allow: (rule: LimitRule, key: string) => Promise<boolean> }} Limiter
 */

/** The default until production enforcement lands: everything fits. */
export const noLimits = /** @type {Limiter} */ ({ allow: async () => true });

/**
 * Check one call against its rule. Throws a `slow-down` refusal (429) when
 * the budget is spent. A limiter that errors lets the call through: a
 * broken limiter must not lock everyone out.
 *
 * @param {Limiter} limiter
 * @param {LimitRule} rule
 * @param {string} key An account id, or a client address for `preview`.
 */
export async function checkLimit(limiter, rule, key) {
	let fits;
	try {
		fits = await limiter.allow(rule, key);
	} catch {
		return;
	}
	if (!fits) throw new Refusal('slow-down');
}
