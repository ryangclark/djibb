<script>
	import IconDotsVertical from '@tabler/icons-svelte/icons/dots-vertical';

	/**
	 * One My List row: name, then price · how many · links. Tapping it opens
	 * the item sheet; ⋮ holds the less frequent actions (Hush ADR 0004).
	 *
	 * @type {{
	 *   row: import('$lib/wishlist/items.js').Row,
	 *   onopen: () => void,
	 *   onreceived: (received: boolean) => void,
	 *   onremove: () => void
	 * }}
	 */
	let { row, onopen, onreceived, onremove } = $props();

	let menuOpen = $state(false);

	const meta = $derived(
		[
			row.fields.price,
			row.want.count === null
				? 'as many as you like'
				: row.want.count > 1
					? `×${row.want.count}`
					: '',
			row.fields.links.length === 1
				? '1 link'
				: row.fields.links.length > 1
					? `${row.fields.links.length} links`
					: ''
		].filter(Boolean)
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

<li class="relative flex items-stretch border-b border-line bg-white">
	<button
		type="button"
		class="min-w-0 flex-1 px-4 py-3 text-left"
		onclick={onopen}
	>
		<span class={['block truncate', row.received && 'text-soft line-through']}
			>{row.name}</span
		>
		{#if meta.length || row.received}
			<span class="block truncate text-sm text-soft">
				{#if row.received}Received{#if meta.length}&ensp;·&ensp;{/if}{/if}{meta.join(
					' · '
				)}
			</span>
		{/if}
	</button>
	<button
		type="button"
		class="px-3 text-soft"
		aria-label="More for {row.name}"
		aria-haspopup="menu"
		aria-expanded={menuOpen}
		onclick={() => (menuOpen = !menuOpen)}
	>
		<IconDotsVertical size={22} aria-hidden="true" />
	</button>

	{#if menuOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="fixed inset-0 z-20" onclick={() => (menuOpen = false)}></div>
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			role="menu"
			tabindex="-1"
			onkeydown={onKeydown}
			class="absolute top-full right-3 z-30 -mt-2 min-w-52 overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-line"
		>
			<button
				type="button"
				role="menuitem"
				class="block w-full border-b border-line px-4 py-3 text-left"
				onclick={() => choose(() => onreceived(!row.received))}
			>
				{row.received ? 'Not received' : 'Mark received'}
			</button>
			<button
				type="button"
				role="menuitem"
				class="block w-full border-b border-line px-4 py-3 text-left text-red-700"
				onclick={() => choose(onremove)}
			>
				Remove
			</button>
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
