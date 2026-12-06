<script>
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';
	import { getSessionState } from '$lib/session.svelte';
	import { tokenStore } from '$lib/auth/browser.js';
	import { isExpired } from '$lib/auth/tokenStore.js';
	import {
		createEntitySubscriptions,
		setEntitySubscriptions
	} from '$lib/entities/EntitySubscriptions.svelte.js';
	import TabBar from '$lib/components/TabBar.svelte';
	import RenewBanner from '$lib/components/RenewBanner.svelte';

	let { children } = $props();

	const session = getSessionState();

	// Every Hush surface needs a signed-in account (GH #86). The token is
	// the gate, so the shell works offline; the server's answer can still
	// close it (`session.expired`).
	const credential = tokenStore.read();
	const usable = credential !== null && !isExpired(credential);

	/** @param {boolean} expired */
	function toSignIn(expired) {
		const params = new URLSearchParams({ returnTo: page.url.pathname + page.url.search });
		if (expired) params.set('expired', '1');
		goto(`/sign-in?${params}`, { replaceState: true });
	}

	if (!usable) toSignIn(credential !== null);

	$effect(() => {
		if (session.expired) toSignIn(true);
	});

	if (credential && usable) {
		const subscriptions = setEntitySubscriptions(
			createEntitySubscriptions({ accountId: credential.accountId })
		);
		onDestroy(() => void subscriptions.dispose());
	}
</script>

{#if usable}
	<div class="mx-auto min-h-svh max-w-md bg-paper pb-24">
		<RenewBanner />
		{@render children()}
	</div>
	<TabBar />
{/if}
