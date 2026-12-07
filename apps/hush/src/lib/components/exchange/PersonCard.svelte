<script>
	import IconDotsVertical from '@tabler/icons-svelte/icons/dots-vertical';
	import Avatar from '$lib/components/ui/Avatar.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import MenuItem from '$lib/components/ui/MenuItem.svelte';
	import { personColour } from '$lib/exchange/personColour.js';

	/**
	 * One person on an Exchange's grid (Hush ADR 0005 GH #122): each card
	 * in that person's own colour (look E, GH #200), your own dashed and
	 * uncoloured. For the Organizer, a status line and a ⋮ with the
	 * join-link actions (GH #123); everyone else sees the plain card.
	 * A card whose person shares a list opens it (S5, GH #133); your own
	 * opens "Your list".
	 *
	 * @type {{
	 *   card: import('$lib/exchange/exchange.js').PersonCard,
	 *   organizer: boolean,
	 *   canTakeIt: boolean,
	 *   href: string | null,
	 *   onlink: () => void,
	 *   onme: () => void,
	 *   onmine: () => void
	 * }}
	 */
	let { card, organizer, canTakeIt, href, onlink, onme, onmine } = $props();

	let menuOpen = $state(false);

	const status = $derived(
		card.you ? 'You' : card.joined ? 'Joined' : 'Not joined yet'
	);

	/** @param {() => void} action */
	function choose(action) {
		menuOpen = false;
		action();
	}
</script>

<li
	class={[
		'relative flex min-w-0 flex-col items-center gap-px rounded-card px-1 pt-2.5 pb-2.5 text-center',
		card.you
			? 'border-2 border-dashed border-ink'
			: 'edge-bold shadow-pop-sm'
	]}
	style:background={card.you ? undefined : personColour(card.id)}
>
	<span class="mb-1"><Avatar name={card.name} you={card.you} /></span>
	<span class="w-full truncate px-1 text-[15px] font-extrabold"
		>{card.you ? 'You' : card.name}</span
	>
	<!-- The whole card opens their list (or yours); ⋮ sits above it. -->
	{#if card.you}
		<button
			type="button"
			class="absolute inset-0 rounded-card"
			aria-label="Your list in this exchange"
			onclick={onmine}
		></button>
	{:else if href}
		<a
			{href}
			class="absolute inset-0 rounded-card"
			aria-label="See {card.name}’s list"
		></a>
	{/if}
	{#if !organizer}
		<span class="text-[11.5px] font-semibold">
			{card.you
				? card.listId
					? 'List shared'
					: 'List not shared'
				: card.listId
					? 'See their list'
					: 'No list yet'}
		</span>
	{/if}
	{#if organizer}
		<span
			class={[
				'mt-0.5 rounded-full px-2 text-[11.5px] font-bold',
				card.joined || card.you
					? 'bg-ink text-sun'
					: 'border-[1.5px] border-dashed border-ink'
			]}
		>
			{status}
		</span>
		{#if !card.joined && !card.you}
			<button
				type="button"
				class="absolute top-0.5 right-0 p-2"
				aria-label="More for {card.name}"
				aria-haspopup="menu"
				aria-expanded={menuOpen}
				onclick={() => (menuOpen = !menuOpen)}
			>
				<IconDotsVertical size={18} stroke={2.25} aria-hidden="true" />
			</button>
		{/if}
	{/if}

	{#if menuOpen}
		<Menu onclose={() => (menuOpen = false)} class="top-8 right-1 min-w-48">
			<MenuItem onclick={() => choose(onlink)}>Send {card.name} their link</MenuItem>
			{#if canTakeIt}
				<MenuItem onclick={() => choose(onme)}>This is me</MenuItem>
			{/if}
			<MenuItem tone="soft" onclick={() => (menuOpen = false)}>Cancel</MenuItem>
		</Menu>
	{/if}
</li>
