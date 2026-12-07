// @ts-check
/**
 * The Hush service's djibb account (Hush ADR 0002). Never the operator
 * `a/djibb`. Shared by the service (`server/djibb/gateway.js`) and the
 * Organizer's client, which makes this account `admin` on each Exchange
 * List it creates (GH #112), so the two can't disagree.
 */
export const SERVICE_ACCOUNT_ID = 'a/hush';
