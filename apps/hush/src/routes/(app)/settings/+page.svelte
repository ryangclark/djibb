<script>
	import IconArrowLeft from '@tabler/icons-svelte/icons/arrow-left';
	import { getSessionState } from '$lib/session.svelte';
	import { tokenStore } from '$lib/auth/browser.js';
	import { signOut } from '$lib/auth/lifecycle.js';
	import { unflushedLedger } from '$lib/replicache/ledger.js';

	const session = getSessionState();
	const credential = tokenStore.read();
	const account = $derived(session.accounts[0]);

	// Hush ADR 0005 (GH #124): warn only when there is something to lose.
	const unsynced = credential ? unflushedLedger.entitiesFor(credential.accountId).length > 0 : false;

	let signingOut = $state(false);
	async function onSignOut() {
		signingOut = true;
		await signOut();
	}
</script>

<header class="flex items-center gap-2 border-b border-line bg-white px-2 py-3">
	<a href="/exchanges" class="p-2 text-soft" aria-label="Back">
		<IconArrowLeft size={22} stroke={1.5} aria-hidden="true" />
	</a>
	<h1 class="text-xl font-bold">Settings</h1>
</header>

<section class="px-4 pt-6">
	<h2 class="text-xs tracking-wider text-soft uppercase">Signed in as</h2>
	<p class="mt-1 font-medium">{account?.display_name ?? account?.email ?? '…'}</p>
	{#if account?.email && account.display_name}
		<p class="text-sm text-soft">{account.email}</p>
	{/if}
	{#if credential?.sharedDevice}
		<p class="mt-2 text-sm text-soft">Shared device: you’ll be signed out when the browser closes.</p>
	{/if}
</section>

<section class="px-4 pt-8">
	{#if unsynced}
		<p class="mb-3 rounded-lg bg-warn-wash px-3 py-2 text-sm text-warn" role="alert">
			Anything not yet synced will be lost.
		</p>
	{/if}
	<button
		type="button"
		onclick={onSignOut}
		disabled={signingOut}
		class="w-full rounded-xl border border-line bg-white px-4 py-3 font-semibold text-warn disabled:opacity-60"
	>
		{signingOut ? 'Signing out…' : 'Sign out'}
	</button>
	<p class="mt-2 text-sm text-soft">Signing out removes everything Hush keeps on this device.</p>
</section>
