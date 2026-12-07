<script>
	import Button from '$lib/components/ui/Button.svelte';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import { claimLine, namedLine } from '$lib/claims/giverView.js';

	/**
	 * One item on someone else's list (the giver's view, GH #94): name, then
	 * price · how many · where its claims stand ("Taken", "1 of 2 claimed",
	 * "You’re getting this"). Tapping it shows the notes and links. With
	 * `onclaim`, a Claim button sits at the row's end, in reach of a thumb;
	 * without it (no Claims to write to, such as your own list) the row is
	 * read-only.
	 *
	 * @type {{
	 *   item: import('$lib/claims/giverView.js').ItemState & { row: import('$lib/wishlist/items.js').Row },
	 *   onclaim?: () => void
	 * }}
	 */
	let { item, onclaim } = $props();

	let open = $state(false);

	const row = $derived(item.row);
	const status = $derived(claimLine(item));
	// "Claimed by Aunt May": named claims only, as the service vouched (S7).
	const who = $derived(namedLine(item));
	const meta = $derived(
		[
			row.fields.price,
			row.want.count === null
				? 'as many as they like'
				: row.want.count > 1
					? `×${row.want.count}`
					: '',
			status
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
	<div class="flex items-center gap-2 pr-3">
		<button
			type="button"
			class="min-w-0 flex-1 py-2.5 pl-4 text-left"
			aria-expanded={hasMore ? open : undefined}
			onclick={() => (open = !open)}
		>
			<!-- Clamped at two lines; open, the whole name shows. -->
			<ListRowText
				name={row.name}
				meta={meta.join(' · ')}
				struck={item.taken}
				full={open}
			/>
			{#if who}
				<span class="block truncate text-[13.5px] font-medium text-soft">{who}</span>
			{/if}
		</button>
		{#if onclaim}
			<Button
				variant="outline"
				size="sm"
				class="flex-none"
				aria-label="Claim {row.name}"
				onclick={onclaim}>Claim</Button
			>
		{/if}
	</div>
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
