/// <reference types="vitest/config" />
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit(), tailwindcss()],
	// Same as `kit.env.dir` in svelte.config.js: the e2e harness's generated
	// config when set, this directory otherwise.
	envDir: process.env.DJIBB_ENV_DIR || undefined,
	server: {
		// Not 5173: djibb-com's dev server owns that port, and both run
		// against the same local worker. This origin must be listed in
		// packages/server-cf/.dev.vars AUTHORIZED_DOMAINS.
		port: 5174,
		strictPort: true
	},
	ssr: {
		// `@djibb/protocol` and `@djibb/client` ship source (no build step,
		// ADR 0014), so Vite must bundle them for SSR. Same as djibb-com.
		noExternal: ['@djibb/protocol', '@djibb/client']
	},
	test: {
		include: ['src/**/*.test.js'],
		environment: 'node'
	}
});
