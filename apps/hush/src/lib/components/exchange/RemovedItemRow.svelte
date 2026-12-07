<script>
	import Button from '$lib/components/ui/Button.svelte';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import { claimLine } from '$lib/claims/giverView.js';

	/**
	 * Your claim on something that isn't on their list any more (GH #118):
	 * named from what you saved when you claimed it (its name, price and
	 * link), with "Removed from the list". The claim stands; you choose
	 * "Still giving it" (which only quiets the warning, on this device) or
	 * "Retract" (an Unclaim, with Undo). Once given, or on a standing list
	 * ("Marked received"), it just says so.
	 *
	 * @type {{
	 *   item: import('$lib/claims/giverView.js').ItemState,
	 *   kept: boolean,
	 *   onkeep?: () => void,
	 *   onretract?: (claims: import('$lib/claims/giverView.js').MyClaim[]) => void
	 * }}
	 */
	let { item, kept, onkeep, onretract } = $props();

	const live = $derived(item.mine.filter((m) => m.status === 'claimed'));
	const snap = $derived(item.mine.find((m) => m.snapshot)?.snapshot ?? null);
	const status = $derived(claimLine(item));
	const meta = $derived(
		[snap?.price, kept && live.length ? 'You’re still giving it' : status]
			.filter(Boolean)
			.join(' · ')
	);
	const href = $derived(
		snap?.link && /^https?:\/\//i.test(snap.link) ? snap.link : null
	);

	/** @param {string} url */
	function linkLabel(url) {
		try {
			return new URL(url).hostname.replace(/^www\./, '');
		} catch {
			return url;
		}
	}
</script>

<li class="flex flex-col gap-2 px-4 py-2.5">
	<div>
		<ListRowText name={item.name || 'Something you claimed'} {meta} />
		{#if href}
			<a
				{href}
				target="_blank"
				rel="noopener noreferrer"
				class="text-[13.5px] font-bold underline decoration-2 underline-offset-3"
				>{linkLabel(href)}</a
			>
		{/if}
	</div>
	{#if live.length && onretract}
		{#if !kept}
			<p class="text-sm font-semibold text-warn">
				It’s gone from their list. You can still give it, or retract your claim.
			</p>
		{/if}
		<div class="flex flex-wrap justify-end gap-2">
			{#if !kept && onkeep}
				<Button variant="outline" size="sm" onclick={onkeep}>Still giving it</Button>
			{/if}
			<Button
				variant="outline"
				size="sm"
				tone="warn"
				aria-label="Retract your claim on {item.name}"
				onclick={() => onretract(live)}>Retract</Button
			>
		</div>
	{/if}
</li>
