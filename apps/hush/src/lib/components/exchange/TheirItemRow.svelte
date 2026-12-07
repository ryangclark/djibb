<script>
	import ListRowText from '$lib/components/ui/ListRowText.svelte';

	/**
	 * One item on someone else's list, read-only (the giver's view, GH #94):
	 * name, then price · how many. Tapping it shows the notes and links.
	 * Claiming comes with the Claims slice.
	 *
	 * @type {{ row: import('$lib/wishlist/items.js').Row }}
	 */
	let { row } = $props();

	let open = $state(false);

	const meta = $derived(
		[
			row.fields.price,
			row.want.count === null
				? 'as many as they like'
				: row.want.count > 1
					? `×${row.want.count}`
					: ''
		].filter(Boolean)
	);
	const hasMore = $derived(
		Boolean(row.fields.notes) || row.fields.links.length > 0
	);

	/** @param {string} url */
	function linkLabel(url) {
		try {
			return new URL(url).hostname.replace(/^www\./, '');
		} catch {
			return url;
		}
	}

	/** @param {string} url */
	const safeHref = (url) => (/^https?:\/\//i.test(url) ? url : null);
</script>

<li>
	<button
		type="button"
		class="w-full py-2.5 pr-3 pl-4 text-left"
		aria-expanded={hasMore ? open : undefined}
		onclick={() => (open = !open)}
	>
		<!-- Clamped at two lines; open, the whole name shows. -->
		<ListRowText
			name={row.name}
			meta={meta.join(' · ')}
			struck={row.received}
			full={open}
		/>
	</button>
	{#if open && hasMore}
		<div class="flex flex-col gap-2 px-4 pb-3 text-[15px] font-medium">
			{#if row.fields.notes}
				<p class="whitespace-pre-line">{row.fields.notes}</p>
			{/if}
			{#each row.fields.links as url (url)}
				{@const href = safeHref(url)}
				{#if href}
					<a
						{href}
						target="_blank"
						rel="noopener noreferrer"
						class="truncate font-bold underline decoration-2 underline-offset-3"
						>{linkLabel(url)}</a
					>
				{:else}
					<span class="truncate text-soft">{url}</span>
				{/if}
			{/each}
		</div>
	{/if}
</li>
