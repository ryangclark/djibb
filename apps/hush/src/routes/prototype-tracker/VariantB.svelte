<script>
	// PROTOTYPE (GH #226), variant B: the spreadsheet as a board. One column
	// per stage, swiped sideways; each gift a card that moves right. Closest
	// to the "Christmas Tracker" spreadsheet: the stage is the column.
	import IconArrowRight from '@tabler/icons-svelte/icons/arrow-right';
	import IconArrowLeft from '@tabler/icons-svelte/icons/arrow-left';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import AddOffListSheet from './AddOffListSheet.svelte';
	import {
		tracker,
		totals,
		stageOf,
		money,
		exchangeOf,
		personColour,
		kindTag,
		planVerb,
		STAGES,
		STAGE_LABEL,
		STAGE_COLOUR,
		SHORT
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */
	/** @typedef {import('./tracker.svelte.js').Stage} Stage */

	/**
	 * Inside variant E ("By stage"): `exchange` narrows it to one Exchange,
	 * and `ideas` keeps Maybes and ideas in their own column whatever the knob.
	 *
	 * @type {{ exchange?: string | null, ideas?: boolean }}
	 */
	let { exchange = null, ideas = false } = $props();

	let adding = $state(false);
	/** @type {HTMLDivElement | undefined} */
	let board = $state();

	const apart = $derived(ideas || tracker.maybes === 'separate');
	const mine = $derived(tracker.gifts.filter((g) => !exchange || g.exchange === exchange));
	const columns = $derived(
		STAGES.map((s) => {
			const gifts = mine.filter((g) => stageOf(g) === s && !(apart && g.kind === 'maybe'));
			return { stage: s, gifts, t: totals(gifts) };
		})
	);
	const maybes = $derived(apart ? mine.filter((g) => g.kind === 'maybe') : []);

	/** @param {number} i */
	function jump(i) {
		const col = board?.children[i + (maybes.length ? 1 : 0)];
		col?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
	}

	/** @param {Gift} g @param {number} step */
	function move(g, step) {
		const i = STAGES.indexOf(stageOf(g)) + step;
		if (i >= 0 && i < STAGES.length) tracker.setStage(g, STAGES[i]);
	}

	/** @param {Stage} s @param {ReturnType<typeof totals>} t */
	const footer = (s, t) =>
		tracker.masked
			? ''
			: s === 'planned'
				? `~${money(t.est)} to spend`
				: `${money(t.spent)} spent${t.est !== t.spent ? ` · est ${money(t.est)}` : ''}`;
</script>

<!-- The stage strip: counts at a glance, tap to jump. -->
<div class="sticky top-[var(--proto-top)] z-[5] bg-paper/95 px-3 pt-3 pb-2 backdrop-blur">
	<div class="flex gap-1">
		{#each columns as c, i (c.stage)}
			<button
				type="button"
				class="flex min-w-0 flex-1 flex-col items-center rounded-2xl edge-thin py-1 leading-tight"
				style:background={STAGE_COLOUR[c.stage]}
				onclick={() => jump(i)}
			>
				<span class="text-[19px] font-extrabold">{c.gifts.length}</span>
				<span class="truncate text-[10.5px] font-bold">{STAGE_LABEL[c.stage]}</span>
			</button>
		{/each}
	</div>
</div>

<div
	bind:this={board}
	class="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-3 px-3 pt-1 pb-4"
	style:scrollbar-width="none"
>
	{#if maybes.length}
		<section class="w-[78%] flex-none snap-start" aria-label={ideas ? 'Ideas' : 'Maybe'}>
			<header class="mb-2 flex items-baseline justify-between rounded-2xl border-2 border-dashed border-ink px-3.5 py-2">
				<h2 class="text-lg font-extrabold">{ideas ? 'Ideas' : 'Maybe'}</h2>
				<span class="text-sm font-bold">{maybes.length}</span>
			</header>
			<ul class="flex flex-col gap-2">
				{#each maybes as m (m.id)}
					<li class="rounded-2xl border-2 border-dashed border-line bg-card p-3">
						<p class="font-semibold">{tracker.label(m)}</p>
						<p class="text-[13px] font-medium text-soft">for {tracker.who(m)}{m.est !== null && !tracker.masked ? ` · ~${money(m.est)}` : ''}</p>
						{#if !tracker.masked}
							<button type="button" class="mt-2 rounded-full edge-thin bg-card px-3 py-0.5 text-sm font-extrabold" onclick={() => tracker.claimMaybe(m)}>{planVerb(m)}</button>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#each columns as c (c.stage)}
		<section class="w-[78%] flex-none snap-start" aria-label={STAGE_LABEL[c.stage]}>
			<header
				class="mb-2 rounded-2xl edge-bold px-3.5 py-2 shadow-pop-sm"
				style:background={STAGE_COLOUR[c.stage]}
			>
				<div class="flex items-baseline justify-between">
					<h2 class="text-lg font-extrabold">{STAGE_LABEL[c.stage]}</h2>
					<span class="text-sm font-bold">{c.gifts.length}</span>
				</div>
				{#if footer(c.stage, c.t)}<p class="text-[12.5px] font-semibold">{footer(c.stage, c.t)}</p>{/if}
			</header>
			<ul class="flex flex-col gap-2">
				{#if c.stage === 'planned' && !tracker.masked}
					<li>
						<button
							type="button"
							class="flex w-full items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-ink/40 py-2.5 text-sm font-bold text-soft"
							onclick={() => (adding = true)}><IconPlus size={16} stroke={2.5} /> Not on anyone’s list</button
						>
					</li>
				{/if}
				{#each c.gifts as g (g.id)}
					{@const ss = exchangeOf(g.exchange).kind === 'assigned'}
					<li class="flex overflow-hidden rounded-2xl border-[1.5px] border-line bg-card">
						<span class="w-2 flex-none" style:background={ss && tracker.masked ? 'var(--color-ink)' : personColour(g.person)}></span>
						<div class="min-w-0 flex-1 p-2.5 pl-3">
							<p class="text-[12.5px] font-extrabold tracking-wide uppercase">
								{tracker.who(g)}{#if g.copy && !tracker.masked}<span class="ml-1 font-bold text-soft normal-case">· jar {g.copy}</span>{/if}
							</p>
							<p class="line-clamp-2 font-semibold">{tracker.label(g)}</p>
							<p class="truncate text-[12.5px] font-medium text-soft">
								{[
									SHORT[g.exchange],
									!tracker.masked && kindTag(g),
									!tracker.masked && (g.spent !== null ? money(g.spent) : g.est !== null ? `~${money(g.est)}` : '')
								]
									.filter(Boolean)
									.join(' · ')}{#if !tracker.masked}
									{#if g.spent !== null && g.est !== null && g.spent !== g.est}
										<span class={g.spent > g.est ? 'text-warn' : ''}>({g.spent > g.est ? '+' : '−'}{money(Math.abs(g.spent - g.est))})</span>
									{/if}
								{/if}
							</p>
							{#if g.note && !tracker.masked}<p class="mt-0.5 truncate text-[12.5px] italic text-soft">“{g.note}”</p>{/if}
						</div>
						{#if !tracker.masked}
							<div class="flex flex-none flex-col justify-between p-1.5">
								{#if c.stage !== 'given'}
									<button
										type="button"
										class="grid size-9 place-items-center rounded-full edge-bold"
										style:background={STAGE_COLOUR[STAGES[STAGES.indexOf(c.stage) + 1]]}
										aria-label="Move {g.name} to {STAGE_LABEL[STAGES[STAGES.indexOf(c.stage) + 1]]}"
										onclick={() => move(g, 1)}><IconArrowRight size={18} stroke={2.5} /></button
									>
								{/if}
								{#if c.stage !== 'planned'}
									<button
										type="button"
										class="grid size-7 place-items-center self-center rounded-full text-soft"
										aria-label="Move {g.name} back"
										onclick={() => move(g, -1)}><IconArrowLeft size={15} stroke={2.5} /></button
									>
								{/if}
							</div>
						{/if}
					</li>
				{:else}
					<li class="rounded-2xl border-2 border-dashed border-line py-6 text-center text-sm font-semibold text-soft">Nothing here</li>
				{/each}
			</ul>
		</section>
	{/each}
	<div class="w-1 flex-none" aria-hidden="true"></div>
</div>

<p class="mx-4 text-center text-[13px] font-semibold text-soft">
	Swipe sideways for each stage. → moves a gift on; two claims on one item are two cards.
</p>

{#if adding}
	<AddOffListSheet onclose={() => (adding = false)} />
{/if}
