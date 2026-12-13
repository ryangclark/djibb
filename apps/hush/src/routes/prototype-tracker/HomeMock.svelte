<script>
	// PROTOTYPE (GH #226): a mock of the Exchanges tab, with each card
	// carrying its date sticker and the days left. The cards go nowhere here.
	import DateSticker from '$lib/components/ui/DateSticker.svelte';
	import ScreenHeader from '$lib/components/ui/ScreenHeader.svelte';
	import { EXCHANGES, daysTo } from './tracker.svelte.js';

	const soonest = [...EXCHANGES].sort((a, b) => (a.date < b.date ? -1 : 1));
	const colours = ['var(--color-pink)', 'var(--color-mint)', 'var(--color-sky)'];
</script>

<ScreenHeader title="Exchanges" />
<ul class="mx-3 mt-5 flex flex-col gap-3.5">
	{#each soonest as e, i (e.id)}
		<li
			class="flex items-center gap-3.5 rounded-card edge-bold p-3.5 shadow-pop"
			style:background={colours[i % colours.length]}
		>
			<DateSticker date={e.date} />
			<div class="min-w-0">
				<h2 class="text-[18px] leading-tight font-extrabold">{e.name}</h2>
				<p class="text-[15px] font-semibold">{daysTo(e.date)} days</p>
			</div>
		</li>
	{/each}
</ul>
