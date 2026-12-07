<script>
	import IconDotsVertical from '@tabler/icons-svelte/icons/dots-vertical';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import MenuItem from '$lib/components/ui/MenuItem.svelte';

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
	const metaText = $derived(
		[row.received ? 'Received' : '', meta.join(' · ')]
			.filter(Boolean)
			.join(' · ')
	);

	/** @param {() => void} action */
	function choose(action) {
		menuOpen = false;
		action();
	}
</script>

<li class="relative flex items-stretch">
	<button
		type="button"
		class="min-w-0 flex-1 py-2.5 pr-1 pl-4 text-left"
		onclick={onopen}
	>
		<ListRowText name={row.name} meta={metaText} struck={row.received} />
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
		<Menu onclose={() => (menuOpen = false)} class="top-full right-3 -mt-2 min-w-52">
			<MenuItem onclick={() => choose(() => onreceived(!row.received))}>
				{row.received ? 'Not received' : 'Mark received'}
			</MenuItem>
			<MenuItem tone="warn" onclick={() => choose(onremove)}>Remove</MenuItem>
			<MenuItem tone="soft" onclick={() => (menuOpen = false)}>Cancel</MenuItem>
		</Menu>
	{/if}
</li>
