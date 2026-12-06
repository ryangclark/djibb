// @ts-check
import { deriveOrigins } from '@djibb/client/origins';

/**
 * The djibb API origin, from `VITE_DJIBB_ORIGIN` (local `wrangler dev` in
 * `.env`, https://api.djibb.com in `.env.production`). The only place Hush
 * reads env, as in djibb-com's `src/lib/config.js`.
 */
export const { apiOrigin, wsOrigin, replicacheHost, replicacheSecure } =
	deriveOrigins(import.meta.env.VITE_DJIBB_ORIGIN);
