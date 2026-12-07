/**
 * Framework-thin adapter over the Workers Rate Limiting bindings (GH #14,
 * #40, #211). The bindings themselves (`RL_ANON_WRITE`, `RL_ANON_SOCKET`,
 * `RL_ACCT_WRITE`, `RL_AUTH_IP`) are declared in `wrangler.toml` under
 * `[[ratelimits]]`; this is the one place request handlers touch them.
 *
 * Why the entity gate exists: anonymous traffic must not be able to mint
 * Durable Objects in bulk. `RL_ANON_WRITE` (strict, per IP) is charged by
 * every anonymous request that can bring a DO into existence: every
 * anonymous `/push`, and an anonymous `/websocket` whose entity has no D1
 * row yet. An anonymous `/websocket` to an entity that already exists
 * mints nothing, and browsers can't put a Bearer on a handshake, so
 * off-domain clients (Hush) open every socket anonymously; those spend
 * only the looser per-IP `RL_ANON_SOCKET`, so a household or CGNAT egress
 * reconnecting its sockets can't lock itself out of sync (GH #211). The
 * gate order is in `src/list/fetch.ts`.
 *
 * The Workers binding does the real, always-on work: a per-key sliding
 * window with zero storage cost, per-colo (not globally exact — irrelevant
 * for abuse mitigation). The complementary Cloudflare WAF edge layer is a
 * dashboard runbook, not code — see `src/auth/README.md`.
 *
 * Deliberately NOT the D1 magic-link limiter (`checkRateLimits`,
 * `auth/d1.ts`): that stays scoped to the rare email path. Extending it to
 * these hot paths would make per-request D1 writes the new bottleneck,
 * defeating #14.
 */
import type { Context } from 'hono';

import type { HonoEnv } from '..';

/**
 * The default `Retry-After` hint, in seconds. The Workers binding reports
 * only `success` — not when the window reopens — so we surface the
 * binding's `period` (60s for all four; see `wrangler.toml`) as an honest
 * upper bound. Callers gating a 10s-period binding should pass `10`.
 */
const DEFAULT_RETRY_AFTER_SECONDS = 60;

/**
 * The IP the request came from, for IP-keyed limits. `CF-Connecting-IP` is
 * the trusted client IP at Cloudflare's edge (same source used by
 * `handleSudoRequest` and `magic.ts`). The fallback keeps every IP-less
 * request (local `wrangler dev`, odd proxies) sharing one brutal bucket
 * rather than each getting its own unthrottled key.
 *
 * Known limitation (accepted): keying anonymous traffic by IP conflates
 * everyone behind a shared egress (CGNAT / mobile carrier / corporate NAT)
 * into one bucket — legitimate contributors there can throttle each other,
 * and one abuser throttles them all. There is no better key for an
 * anonymous principal (no account to name), so this is the deliberate
 * abuse-mitigation trade-off; tune the cap and lean on the WAF layer
 * (see auth/README.md) rather than trying to make the key exact.
 */
export function clientIp(c: Context<HonoEnv>): string {
    return c.req.header('CF-Connecting-IP') ?? 'unknown-ip';
}

/**
 * Charge one hit against `binding` for `key`. Returns a `429` `Response`
 * when the key is over its window, else `null` (caller proceeds).
 *
 * The 429 body mirrors the magic-link limiter's shape
 * (`{ error: 'rate_limited', retry_after_seconds }` + `Retry-After`
 * header) so the existing client handling applies unchanged
 * (`DjibbHttpError` / `MagicLinkRateLimitError` already read
 * `retry_after_seconds` and `Retry-After`).
 */
export async function enforceLimit(
    c: Context<HonoEnv>,
    binding: RateLimit,
    key: string,
    retryAfterSeconds: number = DEFAULT_RETRY_AFTER_SECONDS,
): Promise<Response | null> {
    const { success } = await binding.limit({ key });
    if (success) return null;

    c.header('Retry-After', String(retryAfterSeconds));
    return c.json(
        {
            error: 'rate_limited',
            retry_after_seconds: retryAfterSeconds,
        },
        429,
    );
}
