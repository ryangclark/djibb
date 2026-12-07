<script>
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { DjibbHttpError } from '@djibb/client/transport';
	import { localStore, tokenStore } from '$lib/auth/browser.js';
	import { isExpired } from '$lib/auth/tokenStore.js';
	import { takePending } from '$lib/auth/ceremony.js';
	import { completeSignIn } from '$lib/auth/lifecycle.js';
	import { exchangeCode } from '$lib/api/connect.js';
	import { getSessionState } from '$lib/session.svelte';
	import SignInOptions from '$lib/components/SignInOptions.svelte';

	/**
	 * Where djibb sends the browser back after the connect ceremony:
	 * `/accounts/verified?code=…` (root ADR 0024). There is no error or
	 * decline redirect: a person who doesn't connect just never arrives.
	 */

	const session = getSessionState();

	/** @type {'working' | 'missing-verifier' | 'failed'} */
	let state = $state('working');

	onMount(async () => {
		const code = page.url.searchParams.get('code');
		// No code, no ceremony to finish: leave any pending verifier for the
		// link or Google return that will bring one.
		if (!code) {
			goto('/sign-in', { replaceState: true });
			return;
		}

		const pending = takePending({ storage: localStore });
		const current = tokenStore.read();

		if (!pending) {
			// Reloading this page after signing in lands here too.
			if (current && !isExpired(current)) {
				goto('/', { replaceState: true });
				return;
			}
			// GH #101: the link was opened somewhere other than where it was
			// asked for (another device, or a mail app's own browser).
			state = 'missing-verifier';
			return;
		}

		/** @type {import('$lib/api/connect.js').MintedCredential} */
		let minted;
		try {
			minted = await exchangeCode({ code, verifier: pending.verifier });
		} catch (err) {
			if (!(err instanceof DjibbHttpError)) console.error('connect exchange failed', err);
			state = 'failed';
			return;
		}
		// Signed in. Nothing past here may report the sign-in as failed:
		// completeSignIn stores the token before it wipes anything and only
		// logs a failed wipe; the session fetch supersedes any boot fetch
		// still using an older token, and its outcome is the shell's business.
		await completeSignIn(minted, { sharedDevice: pending.sharedDevice });
		void session.fetchSession();
		goto(pending.returnTo, { replaceState: true });
	});
</script>

<main class="mx-auto flex min-h-svh max-w-md flex-col px-6 pt-16 pb-10">
	{#if state === 'working'}
		<p class="font-medium text-soft" role="status">Signing you in…</p>
	{:else if state === 'missing-verifier'}
		<h1 class="text-[28px] leading-tight font-extrabold">Almost there</h1>
		<p class="mt-3 font-medium">
			Open the link on the same device you asked from — or tap Continue with Google.
		</p>
		<p class="mt-2 text-sm font-medium text-soft">
			A sign-in link only works in the browser that asked for it, and some email apps open links
			in a browser of their own. To sign in here, use Google, or ask for a new link below.
		</p>
		<div class="mt-8"><SignInOptions /></div>
	{:else}
		<h1 class="text-[28px] leading-tight font-extrabold">That didn’t work</h1>
		<p class="mt-3 font-medium">
			This sign-in link has expired or was already used. Please start again.
		</p>
		<div class="mt-8"><SignInOptions /></div>
	{/if}
</main>
