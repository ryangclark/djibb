<script>
	import { afterNavigate, goto } from '$app/navigation';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { scopeOf } from '$lib/claims/lock.js';
	import { page } from '$app/state';
	import { onDestroy } from 'svelte';
	import { getSessionState } from '$lib/session.svelte';
	import { tokenStore } from '$lib/auth/browser.js';
	import { isExpired } from '$lib/auth/tokenStore.js';
	import { watchAccount } from '$lib/auth/lifecycle.js';
	import {
		createEntitySubscriptions,
		setEntitySubscriptions
	} from '$lib/entities/EntitySubscriptions.svelte.js';
	import LockAutoOff from '$lib/components/claims/LockAutoOff.svelte';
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

	// No usable token, but this device held an account and wasn't a
	// shared session (boot wipes those): the sign-in expired.
	if (!usable) toSignIn(credential !== null || tokenStore.lastAccountId() !== null);

	$effect(() => {
		if (session.expired) toSignIn(true);
	});

	// The ✓ lock (Hush ADR 0005): leaving the Exchange or the Giving tab it
	// was unlocked in locks it again. A screen enters its own scope as it
	// opens, so this only ever forgets.
	afterNavigate(({ to }) => {
		if (to && scopeOf(to.url.pathname) !== claimsLock.state.scope) {
			claimsLock.send({ type: 'leave' });
		}
	});

	if (credential && usable) {
		const subscriptions = setEntitySubscriptions(
			createEntitySubscriptions({ accountId: credential.accountId })
		);
		onDestroy(() => void subscriptions.dispose());
		// Another tab signed in as someone else, or the cookie went away:
		// restart the shell for whoever the cookie names now.
		onDestroy(watchAccount(credential.accountId, () => window.location.replace('/')));
	}
</script>

{#if usable}
	<div class="mx-auto min-h-svh max-w-md bg-paper pb-28">
		<RenewBanner />
		{@render children()}
	</div>
	<TabBar />
	<LockAutoOff />
{/if}
