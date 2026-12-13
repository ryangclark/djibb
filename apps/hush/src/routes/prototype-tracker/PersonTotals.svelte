<script>
	// PROTOTYPE (GH #226): the per-person totals, for the variants that
	// aren't laid out by person. Nothing unless Prices is on.
	import { tracker, byPerson } from './tracker.svelte.js';

	/** @type {{ gifts: import('./tracker.svelte.js').Gift[] }} */
	let { gifts } = $props();
</script>

{#if tracker.showPrices}
	<p class="mx-4 mt-2 text-[13px] font-semibold text-soft">
		{byPerson(gifts)
			.filter((p) => tracker.total(p.gifts))
			.map((p) => `${p.name} ${tracker.total(p.gifts)}`)
			.join(' · ')}
	</p>
{/if}
