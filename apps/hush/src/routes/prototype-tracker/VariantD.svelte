<script>
	// PROTOTYPE (GH #226), variant D: "what do I still need to do this
	// week?" Not a list of gifts but a list of next actions (Buy, Chase,
	// Wrap, Hand over), each with a "do it by" worked back from its
	// Exchange's date, soonest first. One tap does the action.
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import DateSticker from '$lib/components/ui/DateSticker.svelte';
	import FoldButton from '$lib/components/ui/FoldButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import SectionTitle from '$lib/components/ui/SectionTitle.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import AddOffListSheet from './AddOffListSheet.svelte';
	import {
		tracker,
		totals,
		stageOf,
		money,
		daysTo,
		exchangeOf,
		planVerb,
		EXCHANGES,
		STAGE_COLOUR,
		STAGE_LABEL,
		SHORT,
		TODAY
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */
	/** @typedef {import('./tracker.svelte.js').Stage} Stage */

	// How far ahead of the day each action should be done: shipping takes
	// about ten days; wrap two days before.
	const LEAD = /** @type {Record<Stage, number>} */ ({ planned: 10, bought: 4, arrived: 2, wrapped: 0, given: 0 });
	const VERB = /** @type {Record<Stage, string>} */ ({ planned: 'Buy', bought: 'Arriving', arrived: 'Wrap', wrapped: 'Hand over', given: '' });
	const DONE = /** @type {Record<Stage, string>} */ ({ planned: 'Bought it', bought: 'It’s here', arrived: 'Wrapped', wrapped: 'Given', given: '' });

	/** @param {string} date @param {number} lead */
	function byDate(date, lead) {
		const [y, m, d] = date.split('-').map(Number);
		const at = new Date(Date.UTC(y, m - 1, d - lead));
		return at.toISOString().slice(0, 10);
	}
	/** @param {string} iso */
	const pretty = (iso) =>
		new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

	const actions = $derived(
		tracker.tracked
			.filter((g) => stageOf(g) !== 'given' && exchangeOf(g.exchange).date)
			.map((g) => {
				const stage = stageOf(g);
				const ex = exchangeOf(g.exchange);
				const due = byDate(ex.date, LEAD[stage]);
				return { g, stage, due, days: daysTo(due) };
			})
			.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))
	);
	/** Gifts from no Exchange have no date to work back from. */
	const anyTime = $derived(
		tracker.tracked
			.filter((g) => stageOf(g) !== 'given' && !exchangeOf(g.exchange).date)
			.map((g) => ({ g, stage: stageOf(g), due: '', days: 99 }))
	);
	const thisWeek = $derived(actions.filter((a) => a.days <= 7));
	const later = $derived(actions.filter((a) => a.days > 7));
	const soonest = $derived([...EXCHANGES].filter((e) => daysTo(e.date) >= 0).sort((a, b) => (a.date < b.date ? -1 : 1)));

	let showLater = $state(false);
	let adding = $state(false);
	let undo = $state.raw(/** @type {{ key: number, message: string, run: () => void } | null} */ (null));
	let undoKey = 0;

	/** @param {Gift} g @param {Stage} stage */
	function act(g, stage) {
		const before = stage;
		tracker.advance(g);
		undo = {
			key: ++undoKey,
			message: `${DONE[stage]}: ${g.name}`,
			run: () => tracker.setStage(g, before)
		};
	}

	/** @param {number} days */
	const when = (days) => (days < 0 ? `${-days}d late` : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days}d`);
</script>

<!-- The next occasions, as stickers: what's coming and how much is left for each. -->
<div class="mx-3 mt-3 flex gap-2 overflow-x-auto pb-1" style:scrollbar-width="none">
	{#each soonest as e (e.id)}
		{@const mine = tracker.tracked.filter((g) => g.exchange === e.id)}
		{@const t = totals(mine)}
		<div class="flex min-w-[46%] flex-none items-center gap-2 rounded-card border-[1.5px] border-line bg-card p-2.5">
			<DateSticker date={e.date} decorative />
			<div class="min-w-0 leading-tight">
				<p class="truncate text-[14px] font-extrabold">{SHORT[e.id]}</p>
				<p class="text-[12px] font-semibold text-soft">in {daysTo(e.date)} days</p>
				<p class="text-[12px] font-semibold text-soft">{t.count - t.by.given - t.by.wrapped} to do</p>
				{#if e.limit && !tracker.masked}
					<p class="text-[12px] font-bold">{money(t.spent || t.est)} of {money(e.limit)} limit</p>
				{/if}
			</div>
		</div>
	{/each}
</div>

<SectionTitle title="This week" count={thisWeek.length} />
<p class="mx-4 -mt-1 mb-2 text-[13px] font-semibold text-soft">
	Today is {pretty(TODAY)}.{#if !tracker.masked}
		{' '}Still to buy this week: ~{money(thisWeek.filter((a) => a.stage === 'planned').reduce((s, a) => s + (a.g.est ?? 0), 0))}.{/if}
</p>
<ListCard label="This week">
	{#each thisWeek as a (a.g.id)}
		{@render row(a)}
	{:else}
		<li class="py-4 text-center text-sm font-semibold text-soft">Nothing due this week.</li>
	{/each}
</ListCard>

<FoldButton label="Later · {later.length}" open={showLater} ontoggle={() => (showLater = !showLater)} />
{#if showLater}
	<ListCard label="Later">
		{#each later as a (a.g.id)}
			{@render row(a)}
		{/each}
	</ListCard>
{/if}

{#if anyTime.length}
	<SectionTitle title="No date" count={anyTime.length} />
	<ListCard label="No date">
		{#each anyTime as a (a.g.id)}
			{@render row(a)}
		{/each}
	</ListCard>
{/if}

{#if !tracker.masked}
	<button
		type="button"
		class="mx-4 mt-3 flex items-center gap-1.5 text-[15px] font-bold text-soft"
		onclick={() => (adding = true)}><IconPlus size={16} stroke={2.5} /> A gift that’s not on anyone’s list</button
	>
{/if}

{#if tracker.maybes === 'separate' && tracker.maybeList.length && !tracker.masked}
	<SectionTitle title="Maybes to decide" count={tracker.maybeList.length} />
	<ListCard label="Maybes to decide">
		{#each tracker.maybeList as m (m.id)}
			<li class="flex items-center gap-2 py-2.5 pr-3 pl-4">
				<span class="min-w-0 flex-1 text-[15px] font-semibold">{m.name} <span class="text-soft">for {tracker.who(m)}</span></span>
				<button type="button" class="rounded-full edge-thin px-3 py-0.5 text-sm font-extrabold" onclick={() => tracker.claimMaybe(m)}>Decide: yes</button>
			</li>
		{/each}
	</ListCard>
{/if}

{#snippet row(/** @type {{ g: Gift, stage: Stage, due: string, days: number }} */ a)}
	<li class="flex items-center gap-2.5 py-2.5 pr-2.5 pl-3">
		<span
			class="w-[74px] flex-none rounded-full edge-thin py-0.5 text-center text-[12.5px] font-extrabold"
			style:background={STAGE_COLOUR[a.stage === 'planned' ? 'bought' : a.stage === 'bought' ? 'arrived' : a.stage === 'arrived' ? 'wrapped' : 'given']}
			>{a.g.kind === 'maybe' && a.stage === 'planned' ? 'Decide' : VERB[a.stage]}</span
		>
		<span class="min-w-0 flex-1 leading-tight">
			<span class="line-clamp-2 text-[15px] font-semibold">{tracker.label(a.g)}{#if a.g.copy && !tracker.masked}<span class="text-soft">&nbsp;({a.g.copy})</span>{/if}</span>
			<span class="block truncate text-[12.5px] font-medium text-soft">
				for {tracker.who(a.g)}{SHORT[a.g.exchange] && ` · ${SHORT[a.g.exchange]}`}{#if a.stage === 'planned' && a.g.est !== null && !tracker.masked}&nbsp;· ~{money(a.g.est)}{/if}
			</span>
			{#if a.due}<span class={['block text-[12.5px]', a.days < 0 ? 'font-bold text-warn' : a.days <= 2 ? 'font-bold text-ink' : 'font-medium text-soft']}>by {pretty(a.due)} ({when(a.days)})</span>{/if}
		</span>
		{#if !tracker.masked}
			{#if a.g.kind === 'maybe'}
				<button
					type="button"
					class="flex-none rounded-full edge-thin bg-card px-3 py-1 text-[13px] font-extrabold"
					aria-label="{planVerb(a.g)}: {a.g.name}"
					onclick={() => tracker.claimMaybe(a.g)}>{planVerb(a.g)}</button
				>
			{:else}
				<button
					type="button"
					class="flex-none rounded-full edge-thin bg-card px-3 py-1 text-[13px] font-extrabold"
					aria-label="{DONE[a.stage]}: {a.g.name}"
					onclick={() => act(a.g, a.stage)}>{DONE[a.stage]}</button
				>
			{/if}
		{/if}
	</li>
{/snippet}

<p class="mx-4 mt-4 text-[12.5px] font-semibold text-soft">
	{STAGE_LABEL.given} gifts and last year’s live under Giving’s history, not here.
</p>

<div class="pointer-events-none fixed inset-x-0 bottom-[var(--proto-bottom)] z-20 mx-auto flex max-w-md justify-center px-3.5">
	{#if undo}
		{#key undo.key}
			<div class="max-w-full">
				<UndoToast message={tracker.masked ? 'Done.' : undo.message} onundo={() => { undo?.run(); undo = null; }} ondismiss={() => (undo = null)} ms={6000} />
			</div>
		{/key}
	{/if}
</div>

{#if adding}
	<AddOffListSheet onclose={() => (adding = false)} />
{/if}
