import adapter from '@sveltejs/adapter-cloudflare';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter(),
		// Where `$env/*` reads .env files. Unset: this directory, as usual.
		// The e2e harness (scripts/e2e) points it at its generated config so
		// it never reads your own .env (docs/agents/local-e2e.md).
		env: { dir: process.env.DJIBB_ENV_DIR || '.' }
	},
	preprocess: [vitePreprocess()]
};

export default config;
