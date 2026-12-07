<script>
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';

	/**
	 * Show or hide a folded-away section, like "Received · 3" or
	 * "Taken (2)" (look E, GH #200): a dashed pill, so it reads as a
	 * control and not as one more row.
	 *
	 * @type {{ label: string, open: boolean, ontoggle: () => void }}
	 */
	let { label, open, ontoggle } = $props();
</script>

<button
	type="button"
	class="mx-4 mt-3 mb-2 inline-flex items-center gap-1 rounded-full border-2 border-dashed border-ink px-3 py-1 text-sm font-bold"
	aria-expanded={open}
	onclick={ontoggle}
>
	{label}
	<IconChevronDown
		size={16}
		stroke={2.5}
		class={open ? 'rotate-180 transition-transform' : 'transition-transform'}
		aria-hidden="true"
	/>
</button>
