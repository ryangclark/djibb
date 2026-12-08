<script>
	import IconCheck from '@tabler/icons-svelte/icons/check';
	import Button from '$lib/components/ui/Button.svelte';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import { claimLine, namedLine } from '$lib/claims/giverView.js';

	/**
	 * One item on someone else's list (the giver's view, GH #94): name, then
	 * price · how many · where its claims stand ("Taken", "1 of 2 claimed",
	 * "You’re getting this", "You and 1 other", "You gave this"). With
	 * `onclaim`, a Claim button sits at the row's end, in reach of a thumb,
	 * even once you've claimed (claiming again raises your own claim, GH
	 * #208); without it (no Claims to write to, such as your own list) the
	 * row is read-only.
	 *
	 * Your own claim, when the item changed since you claimed it, says what
	 * it was (GH #118). Tapping the row shows the notes and links, and your
	 * claim with Unclaim (S8). Your live claim also shows a ✓. With the ✓
	 * lock off (S9) the screen hands in the item as others read it, so none
	 * of this says it's yours.
	 *
	 * @type {{
	 *   item: import('$lib/claims/giverView.js').ItemState & { row: import('$lib/wishlist/items.js').Row },
	 *   onclaim?: () => void,
	 *   onunclaim?: (claim: import('$lib/claims/giverView.js').MyClaim) => void
	 * }}
	 */
	let { item, onclaim, onunclaim } = $props();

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
	/** Your live claims: the ones you can still Unclaim. */
	const live = $derived(item.mine.filter((m) => m.status === 'claimed'));
	/** What changed since you claimed, once, from your oldest live claim. */
	const changed = $derived(live.find((m) => m.changed)?.changed ?? null);
	const was = $derived(
		changed
			? [changed.name && `“${changed.name}”`, changed.price, changed.link && linkLabel(changed.link)]
					.filter(Boolean)
					.join(' · ')
			: ''
	);
	const hasMore = $derived(
		Boolean(row.fields.notes) ||
			row.fields.links.length > 0 ||
			(live.length > 0 && Boolean(onunclaim))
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
				struck={item.taken && live.length === 0}
				full={open}
			/>
			{#if who}
				<span class="block truncate text-[13.5px] font-medium text-soft">{who}</span>
			{/if}
			{#if was}
				<span class="block text-[13.5px] font-semibold text-warn">
					Changed since you claimed: was {was}
				</span>
			{/if}
		</button>
		{#if live.length}
			<!-- Your ✓ (ADR 0005): only while the ✓ lock shows your claims. -->
			<span
				class="grid size-7 flex-none place-items-center rounded-full edge-thin bg-mint"
				data-my-check
				aria-hidden="true"
			>
				<IconCheck size={16} stroke={3} />
			</span>
		{/if}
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
			{#if onunclaim}
				{#each live as m (m.id)}
					<div class="flex items-center justify-between gap-3 rounded-2xl bg-sun-wash px-3 py-2">
						<span class="min-w-0 text-sm">
							<span class="font-bold">Your claim{m.count > 1 ? ` · ${m.count}` : ''}</span>
							{#if m.note}
								<span class="block truncate text-soft">“{m.note}”</span>
							{/if}
						</span>
						<Button
							variant="outline"
							size="sm"
							tone="warn"
							class="flex-none"
							aria-label="Unclaim {row.name}"
							onclick={() => onunclaim(m)}>Unclaim</Button
						>
					</div>
				{/each}
			{/if}
		</div>
	{/if}
</li>
