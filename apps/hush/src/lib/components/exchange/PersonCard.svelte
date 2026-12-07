<script>
	import IconDotsVertical from '@tabler/icons-svelte/icons/dots-vertical';

	/**
	 * One person on an Exchange's grid (Hush ADR 0005 GH #122): all cards
	 * alike, your own muted. For the Organizer, a status line and a ⋮ with
	 * the join-link actions (GH #123); everyone else sees the plain card.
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

	const initial = $derived(card.name.trim().charAt(0).toUpperCase() || '?');
	const status = $derived(
		card.you ? 'You' : card.joined ? 'Joined' : 'Not joined yet'
	);

	/** @param {() => void} action */
	function choose(action) {
		menuOpen = false;
		action();
	}

	/** @param {KeyboardEvent} event */
	function onKeydown(event) {
		if (event.key === 'Escape') menuOpen = false;
	}
</script>

<li
	class={[
		'relative flex flex-col items-center gap-1 rounded-2xl bg-white px-2 pt-4 pb-3 text-center shadow-sm',
		card.you && 'opacity-60'
	]}
>
	<span
		class="flex size-12 items-center justify-center rounded-full bg-accent-wash text-lg font-bold text-accent"
		aria-hidden="true">{card.you ? '★' : initial}</span
	>
	<span class="w-full truncate text-sm">{card.you ? 'You' : card.name}</span>
	<!-- The whole card opens their list (or yours); ⋮ sits above it. -->
	{#if card.you}
		<button
			type="button"
			class="absolute inset-0 rounded-2xl"
			aria-label="Your list in this exchange"
			onclick={onmine}
		></button>
	{:else if href}
		<a
			{href}
			class="absolute inset-0 rounded-2xl"
			aria-label="See {card.name}’s list"
		></a>
	{/if}
	{#if !organizer}
		<span class="text-xs text-soft">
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
				'rounded-full px-2 text-xs',
				card.joined || card.you
					? 'bg-accent-wash text-accent'
					: 'bg-paper text-soft'
			]}
		>
			{status}
		</span>
		{#if !card.joined && !card.you}
			<button
				type="button"
				class="absolute top-1 right-0 p-2 text-soft"
				aria-label="More for {card.name}"
				aria-haspopup="menu"
				aria-expanded={menuOpen}
				onclick={() => (menuOpen = !menuOpen)}
			>
				<IconDotsVertical size={18} aria-hidden="true" />
			</button>
		{/if}
	{/if}

	{#if menuOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="fixed inset-0 z-20" onclick={() => (menuOpen = false)}></div>
		<div
			role="menu"
			tabindex="-1"
			onkeydown={onKeydown}
			class="absolute top-8 right-1 z-30 min-w-48 overflow-hidden rounded-xl bg-white text-left shadow-xl ring-1 ring-line"
		>
			<button
				type="button"
				role="menuitem"
				class="block w-full border-b border-line px-4 py-3 text-left"
				onclick={() => choose(onlink)}
			>
				Send {card.name} their link
			</button>
			{#if canTakeIt}
				<button
					type="button"
					role="menuitem"
					class="block w-full border-b border-line px-4 py-3 text-left"
					onclick={() => choose(onme)}
				>
					This is me
				</button>
			{/if}
			<button
				type="button"
				role="menuitem"
				class="block w-full px-4 py-3 text-left text-soft"
				onclick={() => (menuOpen = false)}
			>
				Cancel
			</button>
		</div>
	{/if}
</li>
