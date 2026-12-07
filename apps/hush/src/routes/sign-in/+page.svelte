<script>
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { tokenStore } from '$lib/auth/browser.js';
	import { isExpired } from '$lib/auth/tokenStore.js';
	import { safeReturnTo } from '$lib/auth/ceremony.js';
	import { onSignedInElsewhere } from '$lib/auth/lifecycle.js';
	import SignInOptions from '$lib/components/SignInOptions.svelte';
	import Note from '$lib/components/ui/Note.svelte';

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
		// sign-in there. The token is a cookie every tab shares, so this tab
		// only needs to notice: the other tab announces it, and coming back
		// to this tab checks too (browsers without BroadcastChannel).
		const follow = () => goto(returnTo, { replaceState: true });
		const check = () => {
			const now = tokenStore.read();
			if (now && !isExpired(now) && now.issuedAt !== current?.issuedAt) follow();
		};
		window.addEventListener('focus', check);
		const unsubscribe = onSignedInElsewhere(check);
		return () => {
			window.removeEventListener('focus', check);
			unsubscribe();
		};
	});
</script>

<main class="mx-auto flex min-h-svh max-w-md flex-col pb-10">
	<header class="mx-3 mt-3 rounded-block edge-chunky bg-lilac px-5 pt-8 pb-6 shadow-pop-lg">
		<h1 class="text-5xl font-extrabold tracking-tight">Hush</h1>
		<p class="mt-2 text-[17px] font-semibold">
			Wishlists and gift exchanges, where the surprise stays a surprise.
		</p>
	</header>

	<div class="px-4">
		{#if expired}
			<Note tone="warn" role="status" class="mt-5">
				Your sign-in has ended. Sign in again to pick up where you left off.
			</Note>
		{:else if renewing}
			<Note role="status" class="mt-5">
				Sign in the same way as before to stay signed in.
			</Note>
		{/if}

		<div class="mt-6">
			<SignInOptions {returnTo} bind:sharedDevice />
		</div>
	</div>
</main>
