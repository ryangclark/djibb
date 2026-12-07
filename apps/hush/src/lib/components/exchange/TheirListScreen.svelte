<script>
	import { onDestroy } from 'svelte';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import TheirItemRow from '$lib/components/exchange/TheirItemRow.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { hushService } from '$lib/service/browser.js';
	import { personOf } from '$lib/exchange/exchange.js';
	import { wishlistRows } from '$lib/wishlist/items.js';
	import {
		exchangeTitle,
		parseExchangeSettings
	} from '$lib/records/exchangeSettings.js';

	/**
	 * A giver's view of one person's shared list (GH #94, minimal): the
	 * Exchange and the person in the header, then "Their list" with what's
	 * still wanted first and a collapsed "Taken" section. Read-only for now:
	 * claiming and Suggestions come with the Claims slices.
	 *
	 * The list is read through ordinary djibb sharing: the Hush service has
	 * made this person a `viewer` on it (S5, GH #133). The page reconciles
	 * first, so a grant that hasn't happened yet happens before the read.
	 *
	 * @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle
	 */

	/** @type {{ suffix: string, slot: string }} */
	let { suffix, slot } = $props();

	const subscriptions = getEntitySubscriptions();
	// svelte-ignore state_referenced_locally
	const exchangeId = `l/${suffix}`;
	// svelte-ignore state_referenced_locally
	const slotId = `i/${slot}`;
	const exchange = subscriptions.open(exchangeId);
	onDestroy(() => exchange.release());

	/** How long to wait on djibb before saying it isn't coming. */
	const PATIENCE_MS = 10_000;

	let ready = $state(false);
	hushService
		.reconcile(exchangeId)
		.catch(() => {})
		.finally(() => (ready = true));

	// The Exchange itself never arriving (gone, or no longer shared).
	let exchangeSlow = $state(false);
	const exchangeTimer = setTimeout(() => (exchangeSlow = true), PATIENCE_MS);
	onDestroy(() => clearTimeout(exchangeTimer));

	// Their list: the wait starts once the reconcile is done and it opens.
	let slow = $state(false);
	$effect(() => {
		if (!ready) return;
		const timer = setTimeout(() => (slow = true), PATIENCE_MS);
		return () => clearTimeout(timer);
	});

	const root = $derived(
		/** @type {{ name?: string, description?: string } | undefined} */ (
			exchange.data[exchangeId]
		)
	);
	const title = $derived(
		root
			? exchangeTitle(root.name ?? '', parseExchangeSettings(root.description))
			: ''
	);
	const person = $derived(root ? personOf(exchange.data, slotId) : null);
	const theirListId = $derived(person?.listId ?? null);

	let list = $state.raw(/** @type {EntityHandle | null} */ (null));
	$effect(() => {
		const id = theirListId;
		if (!ready || !id) return;
		const opened = subscriptions.open(id);
		list = opened;
		return () => {
			opened.release();
			if (list === opened) list = null;
		};
	});

	const loaded = $derived(
		Boolean(list && theirListId && list.data[theirListId])
	);
	const rows = $derived(
		list && theirListId && loaded ? wishlistRows(list.data, theirListId) : []
	);
	const wanted = $derived(rows.filter((r) => !r.received));
	const taken = $derived(rows.filter((r) => r.received));
	let showTaken = $state(false);
</script>

<header
	class="flex items-start gap-2 border-b border-line bg-white px-2 py-3"
>
	<a href="/exchanges/{suffix}" class="p-2 text-soft" aria-label="Back to the exchange">
		<IconChevronLeft size={24} aria-hidden="true" />
	</a>
	<div class="min-w-0 flex-1 py-1">
		<h1 class="truncate text-xl font-bold">{person?.name || 'Their list'}</h1>
		{#if title}<p class="truncate text-sm text-soft">{title}</p>{/if}
	</div>
</header>

{#if !root}
	{#if exchangeSlow}
		<EmptyState title="Can’t open this exchange">
			It may have been deleted, or you’re no longer part of it. Check your
			connection, then try again.
		</EmptyState>
	{:else}
		<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
			Opening…
		</p>
	{/if}
{:else if !person}
	<EmptyState title="Not in this exchange">
		This person isn’t in the exchange any more.
	</EmptyState>
{:else if !theirListId}
	<EmptyState title="No list yet">
		{person.name} hasn’t shared a list here yet.
	</EmptyState>
{:else if !loaded}
	{#if slow}
		<EmptyState title="Can’t open their list">
			{person.name}’s list isn’t open to you yet. Try again in a moment.
		</EmptyState>
	{:else}
		<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
			Opening {person.name}’s list…
		</p>
	{/if}
{:else}
	<h2 class="px-4 pt-4 pb-2 text-xs tracking-wider text-soft uppercase">
		Their list ({rows.length})
	</h2>
	{#if rows.length === 0}
		<EmptyState title="Nothing on it yet">
			{person.name} hasn’t added anything yet.
		</EmptyState>
	{:else}
		<ul aria-label="Their list">
			{#each wanted as row (row.id)}
				<TheirItemRow {row} />
			{/each}
		</ul>
		{#if taken.length}
			<button
				type="button"
				class="w-full px-4 pt-5 pb-2 text-left text-xs tracking-wider text-soft uppercase"
				aria-expanded={showTaken}
				onclick={() => (showTaken = !showTaken)}
			>
				Taken ({taken.length})
				<span aria-hidden="true">{showTaken ? '▴' : '▾'}</span>
			</button>
			{#if showTaken}
				<ul aria-label="Taken">
					{#each taken as row (row.id)}
						<TheirItemRow {row} />
					{/each}
				</ul>
			{/if}
		{/if}
	{/if}
	<div class="h-20" aria-hidden="true"></div>
{/if}
