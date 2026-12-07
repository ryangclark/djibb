import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { verifyRequestOrigin } from './utils/origin';
import {
    ACTIVE_ACCOUNT_HEADER,
    PUSH_OUTCOMES_HEADER,
} from '@djibb/protocol/websocket/constants';

import { CatalogApp } from './catalog/fetch';
import { list_app, template_app, workspace_app } from './list/fetch';
import { WorkspaceInviteApp } from './workspace/inviteResolver';
import type { AuthorizationRole } from '@djibb/protocol/auth/rules';
import type { EntityRow } from './derived-index/d1';
import type { RequestPrincipal } from './auth/principal';
import { Auth_App } from './auth/fetch';
import { DjibbError } from '@djibb/protocol/errors';
import { DjibbList } from './list/durable_object';
import { AccountApp, UserApp } from './account/fetch';
import { runScheduledSweeps } from './scheduled';

/**
 * Associate bindings declared in wrangler.toml with TypeScript types.
 */
export type Bindings = {
    API_ORIGIN: string;
    AUTHORIZED_DOMAINS: string;
    ENV: string;
    DJIBB_AUTH: D1Database;
    DJIBB_LIST: DurableObjectNamespace<DjibbList>;
    KV_AUTH: KVNamespace;

    // OAuth
    OAUTH_GOOGLE_CLIENT_ID: string;
    OAUTH_GOOGLE_CLIENT_SECRET: string;

    // Email (Cloudflare Email Sending)
    EMAIL: SendEmail;
    EMAIL_FROM: string;

    // Workers Rate Limiting bindings (GH #14, #40). Declared in
    // wrangler.toml under `[[ratelimits]]`; enforced via
    // `src/utils/rateLimit.ts`. `RL_ANON_WRITE` / `RL_ACCT_WRITE` gate
    // entity writes (keyed by IP / account); `RL_ANON_SOCKET` is charged
    // on every anonymous websocket handshake per IP (GH #211; one to a
    // not-yet-existing entity pays `RL_ANON_WRITE` too);
    // `RL_AUTH_IP` gates the auth endpoints (OAuth callback, session
    // detach, connect/token) per IP.
    RL_ANON_WRITE: RateLimit;
    RL_ANON_SOCKET: RateLimit;
    RL_ACCT_WRITE: RateLimit;
    RL_AUTH_IP: RateLimit;
};

export type Variables = {
    authorized_role: AuthorizationRole;
    /**
     * The account `authorized_role` was resolved for, when that is
     * unambiguous (see `resolveRequestActor`). Used only as the audit-log
     * author of mutations that make no `accountId` claim (GH #111); it
     * never changes who a mutation runs as. Null for anonymous requests,
     * ambiguous multi-account sessions, and pre-init entities.
     */
    resolved_account_id: string | null;
    /**
     * `authorized_role` is the entity's `default_role`, not a grant (see
     * `resolveRequestActor`). False for pre-init entities, whose role is
     * the creator's. GH #98 follow-up: caps floor appenders in the DO.
     */
    role_from_default_floor: boolean;
    /**
     * The request carried a session cookie (even a blank or invalid one)
     * or an `Authorization` header (see `presentsCredential`). False only
     * for a genuinely credential-free request. Lets the DO tell an
     * anonymous visitor from a lapsed credential (ADR 0020 amendment).
     */
    credential_presented: boolean;
    entity: EntityRow | null;
    entity_id: string;
    id: DurableObjectId;
    /**
     * Who this request resolves to (ADR 0022 §2): the single
     * request→Account seam's output. One discriminated union
     * (`anonymous | session | credential`) replaces the former
     * `session` + `credential` pair and the synthesized fake session.
     * Every client funnels through `resolvePrincipal` into this value.
     */
    principal: RequestPrincipal;
    list: DurableObjectStub<DjibbList>;
};

export interface HonoEnv {
    Bindings: Bindings;
    Variables: Variables;
}

// We must export the Durable Object class from `index.ts`.
export { DjibbList };

const app = new Hono<HonoEnv>();

// Middleware inits.
app.use(
    /**
     * This function acts as a controller to add CORS headers to the
     * `Response`s to most routes. We can't add those headers to the
     * WebSocket `Response`, though, because they're immutable.
     *
     * It seemed convenient enough to have the `cors()` middleware run
     * on all the routes, though, and find a way to have a negative
     * condition (positive conditions are easier, I think) in the `path`
     * param you can pass to Hono's `use()` function here.
     *
     * To get an exclusion condition for the WebSocket endpoint, I had
     * to hook things up a little funky. Ordinarily, you pass `cors()`
     * directly to `app.use()`, like `app.use(cors(myCorsConfig))`. To
     * get the conditional we need, though, we instead return a
     * middleware function that returns a middleware's result. It sounds
     * more complicated than it is. Just imagine what `app.use()` expects
     * to receive as a param, and it gets clearer – just get that function
     * what it needs, depending on the conditions.
     */
    (c, next) => {
        // Can't use CORS middleware for Websocket connections because CORS
        // changes the Response headers, and headers are immutable for WS.
        //
        // I tried for a while to get the Hono routing to use a negative
        // lookahead regexp, but couldn't get it to work. Oh well.
        // Could instead rearrange the middleware to occur AFTER the
        // handler for the websocket endpoint, BUT we are using the subrouter
        // pattern, so that doesn't quite work...
        if (c.req.path.includes('websocket')) return next();

        const originHeader = c.req.header('Origin') || '';
        const originVerified = verifyRequestOrigin(
            originHeader,
            c.env.AUTHORIZED_DOMAINS
        );

        // CORS middleware.
        // Note that we have to call this function as the return because
        // we're faking things out here.
        return cors({
            // Request headers a cross-origin client may send (GH #102).
            // `X-Djibb-Active-Account` is set by `@djibb/client`'s
            // transport; `X-Djibb-Push-Outcomes` is the one-shot push's
            // opt-in *request* header (its refusals come back in the
            // body, not a header).
            allowHeaders: [
                'Authorization',
                'Content-Type',
                'x-replicache-requestid',
                ACTIVE_ACCOUNT_HEADER,
                PUSH_OUTCOMES_HEADER,
            ],
            // Response headers a cross-origin client may read. A browser
            // hides any header that isn't CORS-safelisted unless it's
            // listed here, and djibb.com reads `Retry-After` off
            // rate-limited responses (`lib/api/magicLink.js`).
            exposeHeaders: ['Retry-After'],
            credentials: originVerified,
            origin: originVerified ? originHeader : '*',
        })(c, next);
    },
    // CSRF middleware
    async (c, next) => {
        if (c.req.method === 'GET') {
            await next();
            return;
        }

        // Magic-link consume is exempt from the AUTHORIZED_DOMAINS
        // origin check (ADR 0010). The interstitial click-through
        // page is served from API_ORIGIN and POSTs same-origin, so
        // the inbound Origin will be API_ORIGIN — which isn't (and
        // shouldn't be) in AUTHORIZED_DOMAINS. CSRF defense for this
        // route is the bearer secret in the request body: only the
        // email recipient has it. See workers/src/auth/magic.ts.
        if (c.req.path === '/auth/magic/consume') {
            await next();
            return;
        }

        // Connect-ceremony token exchange (ADR 0024 §1) is exempt for the
        // same reason: an off-domain client POSTs here from its own origin
        // (not in AUTHORIZED_DOMAINS by design), and its authenticity is the
        // body-carried authorization code + PKCE verifier — a secret only the
        // client that started the ceremony holds. See workers/src/auth/connect.ts.
        if (c.req.path === '/auth/connect/token') {
            await next();
            return;
        }

        // Connect-ceremony disclosure decision (ADR 0024 §3) is exempt for the
        // same reason as /magic/consume: the approve/decline form posts from
        // the worker's own consent page, whose Origin is API_ORIGIN (not in
        // AUTHORIZED_DOMAINS). Its authenticity is the single-use `pending`
        // handle in the body — a secret only the browser that finished the
        // ceremony was handed. See workers/src/auth/connect.ts.
        if (c.req.path === '/auth/connect/consent') {
            await next();
            return;
        }

        const originHeader = c.req.header('Origin');

        const hostHeader = c.req.header('Host');
        if (
            !originHeader ||
            !hostHeader ||
            !verifyRequestOrigin(originHeader, c.env.AUTHORIZED_DOMAINS)
        ) {
            return c.body(null, 403);
        }
        await next();
    }
);

// TODO: check if this is the best thing to return here.
app.get('/', c => c.text('hello, djibb!'));

app.route('/a', AccountApp);
app.route('/auth', Auth_App);
app.route('/entities', CatalogApp);
// ADR 0011 §7b.3: `/invitations/*` (token-based legacy workspace
// invitations) is gone. Invites live on the entity DO via ADR 0009.
app.route('/list', list_app);
app.route('/template', template_app);
app.route('/u', UserApp);
// ADR 0011 §7b.4: `/workspace/*` is now the Replicache + websocket
// entity surface (push/pull/websocket on a workspace DjibbList). The
// legacy HTTP write surface (POST `/`, GET `/:slug`, PATCH `/:slug`,
// DELETE `/:slug`, POST `/:slug/leave`, /:slug/members/*) is gone —
// workspace create/update/leave/role-change/remove now dispatch through
// DO mutators (`createWorkspace`, `renameWorkspace`, `setWorkspaceImage`,
// `changeMemberRole`, `removeMember`, `leaveMember`) which the pages
// app fires via Replicache on a per-workspace client. Reads come from
// the `entity_memberships` projection via `/a/<id>/workspaces`.
app.route('/workspace', workspace_app);

// ADR 0011 §Step 10d.3: slug→id resolver for the pre-membership
// workspace-invite accept surface. Mounted separately from
// `/workspace` (a generic entity router that requires an `id` query
// param) — gated on the caller holding a pending invite.
app.route('/workspace-invite', WorkspaceInviteApp);

app.onError(err => {
    if (err instanceof DjibbError) {
        return new Response(err.message || '', { status: err.httpStatusCode });
    }

    console.error('Unexpected Top-Level Error:', err);

    return new Response('Unexpected Error', { status: 500 });
});

/**
 * Cron trigger (wrangler.toml `[triggers]`). Fans out to the sweep
 * dispatcher; `waitUntil` keeps the invocation alive until the sweeps
 * finish. See `src/scheduled.ts`.
 */
const scheduled: ExportedHandlerScheduledHandler<Bindings> = (
    _controller,
    env,
    ctx
) => {
    ctx.waitUntil(runScheduledSweeps(env));
};

// Default export is the handler object (fetch + scheduled) rather than
// the bare Hono app, so the Workers runtime can dispatch the cron. The
// DjibbList Durable Object stays a named export (above).
export default {
    fetch: app.fetch,
    scheduled,
} satisfies ExportedHandler<Bindings>;
