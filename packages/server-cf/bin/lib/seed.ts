/**
 * Shared, pure core of the operator seed CLIs (`seed-operator`,
 * `seed-service`): mint an `issued_credentials` Bearer token and build the
 * D1 SQL that seeds an account + its token.
 *
 * No `node:` imports and no imports at all — Web Crypto only — so the same
 * file runs under plain `node` (the bins) and inside workerd (the vitest
 * pool, `test/seedService.test.ts`, which executes this exact SQL against
 * the test D1). The bins do the I/O (`wrangler d1 execute`); everything a
 * test needs to trust lives here.
 */

/**
 * Mirrors `OPERATOR_ACCOUNT_ID` in `packages/protocol/src/list/index.ts`
 * (asserted equal by `test/seedService.test.ts`). Kept as a literal, not
 * imported, because Node's type-stripping can't follow the protocol
 * package's import resolution.
 */
export const OPERATOR_ACCOUNT_ID = 'a/djibb';

/** url-safe 64-char alphabet, matching `@djibb/protocol` id. */
const URLSAFE =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Mirrors `ID_LENGTH` so the credential id looks like any `newId('credential')`. */
const ID_SUFFIX_LEN = 21;
/**
 * Mirrors `SECRET_LENGTH` in `src/auth/credential.ts`: 43 url-safe chars
 * ≈ 258 bits of entropy — the threshold that makes unsalted SHA-256
 * storage safe. `VerifyBearerCredential` length-gates the secret on it.
 */
const SECRET_LEN = 43;

/** A fresh url-safe random string (256 % 64 === 0, so unbiased). */
function randomUrlSafe(len: number): string {
    const bytes = crypto.getRandomValues(new Uint8Array(len));
    let out = '';
    for (let i = 0; i < len; i++) out += URLSAFE[bytes[i]! % 64];
    return out;
}

/** SHA-256(raw) as lowercase hex — mirrors `hashSecret` in `src/auth/d1.ts`. */
async function sha256Hex(raw: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(raw)
    );
    return Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

export type SeedCredential = {
    /** Public handle, `c/<21>`. */
    credentialId: string;
    /** SHA-256(secret) — the only part of the secret that is stored. */
    secretHash: string;
    /** `<credentialId>.<secret>` — print once, never store. */
    token: string;
};

/**
 * A fresh Bearer credential (ADR 0022). The token is
 * `<credential_id>.<secret>`; only SHA-256(secret) goes into D1, so a DB
 * read can't reconstruct it.
 */
export async function mintBearerCredential(): Promise<SeedCredential> {
    const credentialId = `c/${randomUrlSafe(ID_SUFFIX_LEN)}`;
    const secret = randomUrlSafe(SECRET_LEN);
    return {
        credentialId,
        secretHash: await sha256Hex(secret),
        token: `${credentialId}.${secret}`,
    };
}

/** A single-quoted SQL string literal. */
export function sqlString(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Validate a `--account` id for `seed-service`. Must be a plain
 * `a/<name>` id (url-safe chars, so it is also safe to interpolate) and
 * must never be the operator: the DO grants operator privileges by id
 * alone (`envelope.accountId === OPERATOR_ACCOUNT_ID`), so a "service"
 * seeded at that id would be the operator.
 */
export function parseServiceAccountId(raw: string): string {
    if (!/^a\/[A-Za-z0-9_-]{2,64}$/.test(raw)) {
        throw new Error(
            `invalid account id "${raw}": expected a/<name> (2–64 of A–Z a–z 0–9 _ -)`
        );
    }
    if (raw === OPERATOR_ACCOUNT_ID) {
        throw new Error(
            `refusing to seed the operator account (${OPERATOR_ACCOUNT_ID}) as a service account`
        );
    }
    return raw;
}

/**
 * The `provider_client_id` that marks a seed-service account. The column
 * is NOT NULL and `AccountSchema` requires `provider_name` ∈ {djibb,
 * google}, so the row uses `djibb` with this non-email value. Sign-in
 * never matches it: magic-link resolves accounts by the `email` column
 * (NULL here) and Google by `provider_name = 'google'`.
 */
export function serviceProviderClientId(accountId: string): string {
    return `service:${accountId}`;
}

/**
 * SQL predicate: `accountId` names a live seed-service account (no email,
 * the service marker, not tombstoned). Every write that touches
 * credentials is gated on it, so a typo'd or reused id that belongs to a
 * real person never gets a token minted or revoked.
 */
function isServiceAccountSql(accountId: string): string {
    return (
        `EXISTS (SELECT 1 FROM accounts WHERE id = ${sqlString(accountId)} ` +
        `AND email IS NULL ` +
        `AND provider_client_id = ${sqlString(serviceProviderClientId(accountId))} ` +
        `AND time_deleted IS NULL)`
    );
}

/**
 * Soft-revoke every live credential for `accountId` (rows kept for
 * history), except `keepCredentialId` — the token just minted.
 */
function revokeSql(
    accountId: string,
    opts: { guard?: string; keepCredentialId?: string } = {}
): string {
    return (
        `UPDATE issued_credentials SET time_revoked = unixepoch() ` +
        `WHERE account_id = ${sqlString(accountId)} AND time_revoked IS NULL` +
        (opts.keepCredentialId
            ? ` AND credential_id <> ${sqlString(opts.keepCredentialId)}`
            : '') +
        (opts.guard ? ` AND ${opts.guard}` : '') +
        `;`
    );
}

/**
 * Seed a **service account** (GH #108, Hush ADR 0002) and rotate its token.
 *
 * - The account: `INSERT OR IGNORE`, so re-running keeps it. No email, no
 *   sign-in identity, no flags, no user name — nobody can sign in as it,
 *   so nobody can step up (sudo is proof-of-inbox) and delete it, and the
 *   purge sweep (tombstoned rows only) never reaches it. Epoch-int
 *   timestamps: `AccountSchema` does `new Date(value * 1000)`.
 * - Inserts the new token, *then* revokes every other live token, so
 *   re-running *is* rotation and `credential: null` (`--revoke`) is
 *   revoke-only. The order matters: `wrangler d1 execute --file` is not
 *   one transaction, and revoking first would leave the account with no
 *   live token if the insert then failed.
 * - The new token is non-expiring (`time_expires` NULL) and unbound
 *   (`bound_entity_id` NULL).
 *
 * Both credential writes are gated on {@link isServiceAccountSql}.
 */
export function buildServiceSeedSql(args: {
    accountId: string;
    displayName: string;
    label: string;
    credential: SeedCredential | null;
}): string[] {
    const accountId = parseServiceAccountId(args.accountId);
    const guard = isServiceAccountSql(accountId);
    const statements: string[] = [];

    if (args.credential) {
        statements.push(
            `INSERT OR IGNORE INTO accounts ` +
                `(id, display_name, email, email_verified, flags, image, provider_name, provider_client_id, time_created, time_updated, user_name) ` +
                `VALUES (${sqlString(accountId)}, ${sqlString(args.displayName)}, NULL, 0, NULL, NULL, 'djibb', ` +
                `${sqlString(serviceProviderClientId(accountId))}, unixepoch(), unixepoch(), NULL);`
        );
    }

    if (args.credential) {
        const { credentialId, secretHash } = args.credential;
        statements.push(
            `INSERT INTO issued_credentials ` +
                `(credential_id, secret_hash, account_id, label, bound_entity_id, time_created, time_expires) ` +
                `SELECT ${sqlString(credentialId)}, ${sqlString(secretHash)}, ${sqlString(accountId)}, ` +
                `${sqlString(args.label)}, NULL, unixepoch(), NULL ` +
                `WHERE ${guard};`
        );
    }

    statements.push(
        revokeSql(accountId, {
            guard,
            keepCredentialId: args.credential?.credentialId,
        })
    );

    return statements;
}

/**
 * Seed the platform **operator** and a fresh token (unchanged behaviour of
 * `seed-operator`): idempotent operator row, optional revoke of prior
 * operator tokens (`--rotate`), then a new non-expiring credential.
 */
export function buildOperatorSeedSql(args: {
    credential: SeedCredential;
    rotate: boolean;
}): string[] {
    const statements = [
        `INSERT OR IGNORE INTO accounts ` +
            `(id, display_name, email, email_verified, provider_name, provider_client_id, time_created, time_updated, user_name) ` +
            `VALUES ('${OPERATOR_ACCOUNT_ID}', 'djibb', 'operator@djibb.internal', 1, 'djibb', 'operator', unixepoch(), unixepoch(), 'djibb-operator');`,
        `INSERT INTO issued_credentials ` +
            `(credential_id, secret_hash, account_id, label, time_created) ` +
            `VALUES (${sqlString(args.credential.credentialId)}, ${sqlString(args.credential.secretHash)}, ` +
            `'${OPERATOR_ACCOUNT_ID}', 'djibb operator CLI', unixepoch());`,
    ];
    // Insert first, then revoke the rest: same reason as the service path.
    if (args.rotate) {
        statements.push(
            revokeSql(OPERATOR_ACCOUNT_ID, {
                keepCredentialId: args.credential.credentialId,
            })
        );
    }
    return statements;
}

/**
 * Classify an `accounts` row looked up before seeding, so the CLI can
 * fail loudly instead of relying on the SQL guard's silent no-op.
 */
export function classifyExistingAccount(
    accountId: string,
    row: {
        email: string | null;
        provider_client_id: string;
        time_deleted: number | null;
    } | null
): 'absent' | 'service' | 'not-service' | 'deleted' {
    if (!row) return 'absent';
    if (row.time_deleted != null) return 'deleted';
    if (
        row.email == null &&
        row.provider_client_id === serviceProviderClientId(accountId)
    ) {
        return 'service';
    }
    return 'not-service';
}
