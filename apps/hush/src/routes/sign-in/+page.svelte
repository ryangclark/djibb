<script>
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { tokenStore } from '$lib/auth/browser.js';
	import { isExpired, CREDENTIAL_KEY } from '$lib/auth/tokenStore.js';
	import { safeReturnTo } from '$lib/auth/ceremony.js';
	import { onSignedInElsewhere } from '$lib/auth/lifecycle.js';
	import SignInOptions from '$lib/components/SignInOptions.svelte';

	const returnTo = safeReturnTo(page.url.searchParams.get('returnTo') ?? '/');
	const expired = page.url.searchParams.get('expired') === '1';
	const renewing = page.url.searchParams.get('renew') === '1';

	const current = tokenStore.read();
	// Renewing keeps the person's earlier choice of storage.
	let sharedDevice = $state(current?.sharedDevice ?? false);

	onMount(() => {
		if (!renewing && current && !isExpired(current) && !expired) {
			goto(returnTo, { replaceState: true });
			return;
		}
		// A magic link opened in another tab of this browser finishes
		// sign-in there; follow it here too. The tab announces it (which
		// also hands over a shared-device token, since sessionStorage
		// raises no `storage` event); the `storage` event is a fallback for
		// browsers without BroadcastChannel.
		const follow = () => goto(returnTo, { replaceState: true });
		/** @param {StorageEvent} event */
		const onStorage = (event) => {
			if (event.key === CREDENTIAL_KEY && event.newValue) follow();
		};
		window.addEventListener('storage', onStorage);
		const unsubscribe = onSignedInElsewhere(follow);
		return () => {
			window.removeEventListener('storage', onStorage);
			unsubscribe();
		};
	});
</script>

<main class="mx-auto flex min-h-svh max-w-md flex-col px-6 pt-16 pb-10">
	<h1 class="text-4xl font-bold tracking-tight">Hush</h1>
	<p class="mt-2 text-soft">Wishlists and gift exchanges, where the surprise stays a surprise.</p>

	{#if expired}
		<p class="mt-6 rounded-lg bg-warn-wash px-3 py-2 text-sm text-warn" role="status">
			Your sign-in has ended. Sign in again to pick up where you left off.
		</p>
	{:else if renewing}
		<p class="mt-6 rounded-lg bg-accent-wash px-3 py-2 text-sm text-accent" role="status">
			Sign in the same way as before to stay signed in.
		</p>
	{/if}

	<div class="mt-8">
		<SignInOptions {returnTo} bind:sharedDevice />
	</div>
</main>
