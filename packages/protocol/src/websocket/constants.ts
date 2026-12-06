// @see https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/readyState
export const WS_STATE = {
    CONNECTING: 0, // The connection is not yet open.
    OPEN: 1, // The connection is open and ready to communicate.
    CLOSING: 2, // The connection is in the process of closing.
    CLOSED: 3, // The connection is closed or couldn't be opened.
};

/**
 * Per-mutation failure status surfaced over the outcome channel
 * (ADR 0005 / 0006, extended by ADR 0009 Slice 3).
 *
 *   - `auth`         — rejected at the role gate (the role lost
 *                      permission between optimistic write and server
 *                      roundtrip), OR an identity-ownership preflight
 *                      check failed (e.g. accept by a session whose
 *                      verified email doesn't match the invite).
 *   - `stale`        — set-family CAS pre-check failed; another client
 *                      moved the field between the snapshot and apply.
 *   - `gone`         — the target row was missing (soft-deleted /
 *                      never existed).
 *   - `precondition` — the operation is well-formed and authorized,
 *                      but the system isn't in a state that permits
 *                      it (rate limit, outstanding-cap, already a
 *                      member, expired invite, ...). 412-shaped.
 *
 * Success is implicit — only failures flow over the channel. The
 * client treats the absence of an outcome as success after pull
 * arrives. ADR 0005 §"Outcome channel."
 */
export type MutationOutcomeStatus =
    | 'auth'
    | 'stale'
    | 'gone'
    | 'precondition';

/**
 * A mutation the server processed but refused to apply — the skip-and-ack
 * shape (ADR 0020): `lastMutationID` advanced, no rows written.
 *
 * Interactive clients learn this from the `mutation_outcome` websocket frame
 * above. Non-interactive ones (the `djibb` CLI: plain HTTP, one-shot client,
 * no websocket) have no channel to receive it, so a refusal is invisible to
 * them — the push returns 200 and the CLI reports success for a write that
 * was dropped. This is the same fact, carried in the `/push` response body
 * for callers that opt in with the `X-Djibb-Push-Outcomes` header. The
 * header keeps Replicache's own pusher on the untouched empty-body path.
 *
 * Flat and primitive-only on purpose: it crosses a Durable Object RPC
 * boundary, where non-serializable or recursive shapes break the types.
 */
export type PushMutationRefusal = {
    mutationId: number;
    /**
     * `'skipped'` covers the envelope-level drops that never reach the
     * outcome channel (unknown mutator, args that failed to parse) — still a
     * silent no-op from the caller's point of view, which is what matters
     * to a client that can't observe outcomes.
     */
    status: MutationOutcomeStatus | 'skipped';
    reason?: string;
    message?: string;
};

/** Request header a non-interactive client sends to opt into refusals. */
export const PUSH_OUTCOMES_HEADER = 'X-Djibb-Push-Outcomes';

/**
 * Request header naming the account a multi-account session acts as, so
 * the server pins role resolution to it (`@djibb/client`'s transport sets
 * it; `auth/resolver.ts` reads it as the cross-account tiebreak).
 */
export const ACTIVE_ACCOUNT_HEADER = 'X-Djibb-Active-Account';

/**
 * Typed wire format. Replaces the plain-string `'pull pls'` poke per
 * ADR 0006. Both directions: server → client only today; if/when
 * client → server messages are added, this discriminated union
 * extends to cover them.
 *
 * `reason` is the structured per-mutator failure code (e.g.
 * `rate_limit_hour`, `already_member`, `identity_unverified`).
 * `message` is the human-readable phrasing the server attached. Both
 * are optional — the legacy DO outcome paths (CAS-stale / target-gone
 * / role-gate) populate neither; the client falls back to its own
 * generic copy.
 */
export type WSMessage =
    | { type: 'poke' }
    | {
          type: 'mutation_outcome';
          mutationID: number;
          status: MutationOutcomeStatus;
          reason?: string;
          message?: string;
      };

/**
 * Wire-format helpers — the constants in this module are the
 * single source of truth for JSON shapes; route handlers and
 * mutator runtime parse / serialize through these.
 */
export function encodeWSMessage(msg: WSMessage): string {
    return JSON.stringify(msg);
}

export function decodeWSMessage(raw: unknown): WSMessage | null {
    if (typeof raw !== 'string') return null;
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
            return parsed as WSMessage;
        }
    } catch {
        // fall through
    }
    return null;
}

/** Query-string key the client uses to tag its websocket with its
 *  Replicache clientID. ADR 0006. */
export const WS_QUERY_CLIENT_ID = 'c';
