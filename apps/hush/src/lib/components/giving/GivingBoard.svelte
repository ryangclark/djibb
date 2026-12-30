<script>
	import IconArrowLeft from '@tabler/icons-svelte/icons/arrow-left';
	import IconArrowRight from '@tabler/icons-svelte/icons/arrow-right';
	import { claimHref } from './DialButton.svelte';
	import { priceTag } from '$lib/claims/giverView.js';
	import { personColour } from '$lib/exchange/personColour.js';
	import { giftLabel } from '$lib/giving/grid.js';
	import { STAGE_LABEL, STAGES } from '$lib/giving/stages.js';

	/**
	 * @typedef {import('$lib/giving/grid.js').TrackerGift} TrackerGift
	 * @typedef {import('$lib/giving/stages.js').Stage} Stage
	 */

	/**
	 * By stage (GH #226): the same gifts as a board, a column per stage,
	 * swiped sideways. The strip on top counts them; a tap jumps there.
	 *
	 * @type {{
	 *   columns: import('$lib/giving/grid.js').TrackerColumn[],
	 *   prices: boolean,
	 *   ready: boolean,
	 *   onstage: (gift: TrackerGift, stage: Stage) => void,
	 *   onopen: (gift: TrackerGift) => void
	 * }}
	 */
	let { columns, prices, ready, onstage, onopen } = $props();

	const NOT_SURE = 'Not sure';
	const COLOUR = /** @type {Record<Stage, string>} */ ({
		planned: 'var(--color-card)',
		bought: 'var(--color-sky)',
		arrived: 'var(--color-lilac)',
		wrapped: 'var(--color-pink)',
		given: 'var(--color-mint)'
	});

	const all = $derived(
		columns.flatMap((c) =>
			c.gifts.map((g) => ({ g, name: c.name, colour: personColour(c.colourId) }))
		)
	);
	const lanes = $derived(
		[null, ...STAGES]
			.map((stage) => ({
				stage,
				label: stage ? STAGE_LABEL[stage] : NOT_SURE,
				colour: stage ? COLOUR[stage] : 'var(--color-card)',
				cards: all.filter(({ g }) => g.stage === stage)
			}))
			// The five stages always; "Not sure" only when there's something in it.
			.filter((l) => l.stage || l.cards.length)
	);

	/** @type {HTMLDivElement | undefined} */
	let board = $state();
	/** @param {number} i */
	function jump(i) {
		const lane = /** @type {HTMLElement | undefined} */ (board?.children[i]);
		const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (board && lane) {
			board.scrollTo({
				left: lane.offsetLeft - 12,
				behavior: calm ? 'auto' : 'smooth'
			});
		}
	}
	/** @param {Stage} stage @param {number} by */
	const step = (stage, by) => STAGES[STAGES.indexOf(stage) + by];
</script>

<div class="flex gap-1 px-3 pb-2">
	{#each lanes as l, i (l.label)}
		<button
			type="button"
			class={[
				'flex min-w-0 flex-1 flex-col items-center rounded-2xl edge-thin py-1 leading-tight',
				!l.stage && 'border-dashed'
			]}
			style:background={l.colour}
			aria-label="{l.label}: {l.cards.length}"
			onclick={() => jump(i)}
		>
			<span class="text-lg font-extrabold">{l.cards.length}</span>
			<span class="max-w-full truncate px-0.5 text-[10.5px] font-bold">{l.label}</span>
		</button>
	{/each}
</div>

<div
	bind:this={board}
	class="relative flex snap-x snap-mandatory scroll-px-3 items-start gap-3 overflow-x-auto px-3 pt-1 pb-2"
	style:scrollbar-width="none"
>
	{#each lanes as l (l.label)}
		<section class="w-[78%] flex-none snap-start" aria-labelledby="lane-{l.stage}">
			<h2
				id="lane-{l.stage}"
				class={[
					'mb-2 rounded-2xl edge-bold px-3.5 py-2 text-lg font-extrabold',
					!l.stage && 'border-dashed'
				]}
				style:background={l.colour}
			>
				{l.label}
			</h2>
			<ul class="flex flex-col gap-2" aria-label={l.label}>
				{#each l.cards as { g, name, colour } (g.id)}
					<li
						class="flex items-stretch overflow-hidden rounded-2xl border-[1.5px] border-line bg-card"
					>
						<span class="w-2 flex-none" style:background={colour}></span>
						<button
							type="button"
							class="min-w-0 flex-1 p-2.5 text-left"
							onclick={() => onopen(g)}
						>
							<span class="block truncate text-[13px] font-extrabold">{name}</span>
							<span class="line-clamp-2 font-semibold break-words">{giftLabel(g)}</span>
							{#if prices && priceTag(g)}
								<span class="block text-[13px] text-soft">{priceTag(g)}</span>
							{/if}
						</button>
						<div class="flex flex-none items-center gap-1 pr-2">
							{#if g.kind === 'maybe'}
								{#if g.href && !g.removed}
									<a
										href={claimHref(g)}
										class="rounded-full edge-thin bg-card px-3 py-1 text-sm font-extrabold"
										aria-label="Claim {g.name}">Claim</a
									>
								{/if}
							{:else if !g.stage}
								<button
									type="button"
									class="rounded-full edge-thin bg-card px-3 py-1 text-sm font-extrabold disabled:opacity-40"
									disabled={!ready}
									aria-label="Plan {g.name}"
									onclick={() => onstage(g, 'planned')}>Plan it</button
								>
							{:else}
								{@const back = step(g.stage, -1)}
								{@const on = step(g.stage, 1)}
								{#if back}
									<button
										type="button"
										class="grid size-9 place-items-center rounded-full text-soft disabled:opacity-40"
										disabled={!ready}
										aria-label="Move {g.name} back to {STAGE_LABEL[back]}"
										onclick={() => onstage(g, back)}
										><IconArrowLeft size={17} stroke={2.5} aria-hidden="true" /></button
									>
								{/if}
								{#if on}
									<button
										type="button"
										class="grid size-9 place-items-center rounded-full edge-bold disabled:opacity-40"
										style:background={COLOUR[on]}
										disabled={!ready}
										aria-label="Move {g.name} to {STAGE_LABEL[on]}"
										onclick={() => onstage(g, on)}
										><IconArrowRight size={18} stroke={2.5} aria-hidden="true" /></button
									>
								{/if}
							{/if}
						</div>
					</li>
				{:else}
					<li
						class="rounded-2xl border-2 border-dashed border-line py-6 text-center text-sm font-semibold text-soft"
					>
						Nothing here
					</li>
				{/each}
			</ul>
		</section>
	{/each}
	<!-- Room for the last stage to reach the left edge. -->
	<div class="w-[14%] flex-none" aria-hidden="true"></div>
</div>
