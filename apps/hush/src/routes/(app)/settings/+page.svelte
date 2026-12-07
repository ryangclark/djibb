<script>
	import Button from '$lib/components/ui/Button.svelte';
	import Note from '$lib/components/ui/Note.svelte';
	import ScreenHeader from '$lib/components/ui/ScreenHeader.svelte';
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

<ScreenHeader
	title="Settings"
	colour="var(--color-pink)"
	back={{ href: '/exchanges', label: 'Back' }}
/>

<section class="mx-3 mt-4 rounded-card border-[1.5px] border-line bg-card px-4 py-3.5">
	<h2 class="text-[13px] font-bold text-soft">Signed in as</h2>
	<p class="mt-1 text-[17px] font-extrabold break-words">
		{account?.display_name ?? account?.email ?? '…'}
	</p>
	{#if account?.email && account.display_name}
		<p class="text-sm font-medium break-words text-soft">{account.email}</p>
	{/if}
	{#if credential?.sharedDevice}
		<p class="mt-2 text-sm font-medium text-soft">
			Shared device: you’ll be signed out when the browser closes.
		</p>
	{/if}
</section>

<section class="px-3 pt-6">
	{#if unsynced}
		<Note tone="warn" role="alert" class="mb-3">Anything not yet synced will be lost.</Note>
	{/if}
	<Button
		variant="outline"
		wide
		class="text-warn"
		onclick={onSignOut}
		disabled={signingOut}
	>
		{signingOut ? 'Signing out…' : 'Sign out'}
	</Button>
	<p class="mt-2 px-1 text-sm font-medium text-soft">
		Signing out removes everything Hush keeps on this device.
	</p>
</section>
