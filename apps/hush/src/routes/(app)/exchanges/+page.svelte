<script>
	import { goto } from '$app/navigation';
	import { onDestroy } from 'svelte';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconChevronRight from '@tabler/icons-svelte/icons/chevron-right';
	import { newId } from '@djibb/protocol/id';
	import TabHeader from '$lib/components/TabHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ExchangeSheet from '$lib/components/exchange/ExchangeSheet.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { getSessionState } from '$lib/session.svelte';
	import { tokenStore, localStore } from '$lib/auth/browser.js';
	import { findMyExchanges } from '$lib/exchange/browser.js';
	import { rememberExchange } from '$lib/exchange/exchange.js';
	import {
		defaultSigning,
		exchangeTitle,
		formatExchangeSettings,
		parseExchangeSettings
	} from '$lib/records/exchangeSettings.js';
	import { SERVICE_ACCOUNT_ID } from '$lib/serviceAccount.js';

	/**
	 * Exchanges: the ones you organize or have joined, and "Start an
	 * exchange" (S4, GH #132).
	 *
	 * @typedef {import('$lib/exchange/exchange.js').FoundExchange} FoundExchange
	 */

	const subscriptions = getEntitySubscriptions();
	const session = getSessionState();
	const accountId = tokenStore.read()?.accountId ?? null;

	let exchanges = $state.raw(/** @type {FoundExchange[] | null} */ (null));
	let failed = $state(false);
	let creating = $state(false);
	let destroyed = false;
	onDestroy(() => (destroyed = true));

	async function load() {
		failed = false;
		if (!accountId) return;
		try {
			const found = await findMyExchanges(accountId);
			if (!destroyed) exchanges = found;
		} catch (err) {
			console.error('Could not list exchanges', err);
			if (!destroyed) failed = true;
		}
	}
	load();

	/** @param {string} listId */
	const href = (listId) =>
		`/exchanges/${listId.slice(listId.indexOf('/') + 1)}`;

	const rows = $derived(
		(exchanges ?? [])
			.map((e) => {
				const settings = parseExchangeSettings(e.description);
				return {
					id: e.id,
					title: exchangeTitle(e.name, settings),
					date: settings.date ?? ''
				};
			})
			.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
	);

	const firstName = $derived(
		(session.accounts[0]?.display_name ?? '').trim().split(/\s+/)[0] ?? ''
	);

	/** @param {import('$lib/exchange/exchange.js').ExchangeDraft} draft */
	async function create({ name, settings }) {
		if (!accountId) return 'You’re not signed in.';
		const listId = newId('list');
		// Held until the Exchange's own page has it open, so the queued
		// writes stay with one live client.
		const handle = subscriptions.open(listId);
		try {
			await handle.mutate.initList({
				listId,
				workspaceId: null,
				name,
				description: formatExchangeSettings(settings)
			});
			// The service runs join links while the Exchange is open (ADR 0002
			// GH #112). Only the owner can grant admin, so this client does.
			await handle.mutate.changeMemberRole({
				listId,
				targetAccountId: SERVICE_ACCOUNT_ID,
				role: 'admin',
				expectedRole: null
			});
			rememberExchange(localStore, accountId, listId);
		} catch (err) {
			handle.release();
			console.error('Could not start the exchange', err);
			return 'Couldn’t start it. Please try again.';
		}
		creating = false;
		await goto(href(listId));
		handle.release();
		return null;
	}
</script>

<TabHeader title="Exchanges" />

{#if failed}
	<EmptyState title="Can’t load your exchanges">
		Check your connection, then
		<button type="button" class="text-accent underline" onclick={load}
			>try again</button
		>.
	</EmptyState>
{:else if exchanges === null}
	<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
		Looking for your exchanges…
	</p>
{:else if rows.length === 0}
	<EmptyState title="No exchanges yet">
		When you join a gift exchange, it shows up here, with everyone’s lists. Or
		start one yourself.
	</EmptyState>
{:else}
	<ul aria-label="Your exchanges">
		{#each rows as row (row.id)}
			<li class="border-b border-line bg-white">
				<a
					href={href(row.id)}
					class="flex items-center justify-between px-4 py-4"
				>
					<span class="font-semibold">{row.title}</span>
					<IconChevronRight size={20} class="text-soft" aria-hidden="true" />
				</a>
			</li>
		{/each}
	</ul>
{/if}

<div
	class="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 mx-auto flex max-w-md justify-end px-4"
>
	<button
		type="button"
		class="pointer-events-auto flex items-center gap-1.5 rounded-full bg-accent py-3 pr-5 pl-4 font-semibold text-white shadow-lg"
		onclick={() => (creating = true)}
	>
		<IconPlus size={20} stroke={2.5} aria-hidden="true" />
		Start an exchange
	</button>
</div>

{#if creating}
	<ExchangeSheet
		initial={{
			name: '',
			settings: {
				notes: '',
				date: null,
				timeZone: null,
				mode: 'open',
				signing: defaultSigning('open'),
				organizer: firstName,
				extra: []
			}
		}}
		title="Start an exchange"
		submitLabel="Start it"
		onsave={create}
		onclose={() => (creating = false)}
	/>
{/if}
