<script>
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import DialButton from './DialButton.svelte';
	import { priceTag, totalTag } from '$lib/claims/giverView.js';
	import { personColour } from '$lib/exchange/personColour.js';
	import { giftLabel } from '$lib/giving/grid.js';

	/**
	 * @typedef {import('$lib/giving/grid.js').TrackerGift} TrackerGift
	 * @typedef {import('$lib/giving/grid.js').TrackerColumn} TrackerColumn
	 */

	/**
	 * Everyone (GH #226): the paper list. A column per person, three across,
	 * the name on top and a plain list of gifts under it, one short line
	 * each. The +s line up along the foot of each row of people.
	 *
	 * @type {{
	 *   columns: TrackerColumn[],
	 *   prices: boolean,
	 *   ready: boolean,
	 *   onmove: (gift: TrackerGift) => void,
	 *   onopen: (gift: TrackerGift) => void,
	 *   onadd: (column: TrackerColumn) => void
	 * }}
	 */
	let { columns, prices, ready, onmove, onopen, onadd } = $props();

	const nameClass =
		'block w-full rounded-lg px-1.5 py-1 text-left text-sm leading-tight font-extrabold break-words';
</script>

<div
	class="mx-3 grid grid-cols-3 gap-y-4 rounded-card border-[1.5px] border-line bg-card px-0.5 py-3"
>
	{#each columns as c, i (c.key)}
		<section
			class={['flex min-w-0 flex-col px-1.5 max-[359px]:px-0.5', i % 3 && 'border-l border-hair']}
			aria-label="For {c.name}"
		>
			<h2>
				{#if c.href}
					<a
						href={c.href}
						class={nameClass}
						style:background={personColour(c.colourId)}>{c.name}</a
					>
				{:else}
					<button
						type="button"
						class={nameClass}
						style:background={personColour(c.colourId)}
						onclick={() => onadd(c)}>{c.name}</button
					>
				{/if}
			</h2>
			{#if prices && totalTag(c.total)}
				<p class="mt-1 px-1.5 text-xs font-bold text-soft">{totalTag(c.total)}</p>
			{/if}
			{#if c.gifts.length}
				<ul class="mt-1" aria-label="Giving to {c.name}">
					{#each c.gifts as g (g.id)}
						<li class="flex items-start">
							<DialButton gift={g} {ready} onmove={() => onmove(g)} />
							<button
								type="button"
								class={[
									'min-h-8 min-w-0 flex-1 py-[7px] text-left text-[13.5px] leading-[18px] font-medium max-[359px]:text-xs',
									(!g.stage || g.stage === 'given') && 'text-soft'
								]}
								onclick={() => onopen(g)}
							>
								<span class="line-clamp-2 break-words text-pretty">{giftLabel(g)}</span>
								{#if prices && priceTag(g)}
									<span class="block text-xs text-soft">{priceTag(g)}</span>
								{/if}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			<button
				type="button"
				class="mt-auto grid h-9 w-full place-items-center text-soft"
				aria-label="Add a gift for {c.name}"
				onclick={() => onadd(c)}
			>
				<IconPlus size={16} stroke={2.5} aria-hidden="true" />
			</button>
		</section>
	{/each}
</div>
