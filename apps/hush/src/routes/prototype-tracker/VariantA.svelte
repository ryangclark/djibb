<script>
	// PROTOTYPE (GH #226), variant A: a stage chip on each row of today's
	// Giving tab, grouped by person. Tap the chip to move it on one stage;
	// hold it (or tap ⋯) for a sheet to pick any stage, the spend and a note.
	import IconDots from '@tabler/icons-svelte/icons/dots';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import Avatar from '$lib/components/ui/Avatar.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import FoldButton from '$lib/components/ui/FoldButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import SectionTitle from '$lib/components/ui/SectionTitle.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import AddOffListSheet from './AddOffListSheet.svelte';
	import {
		tracker,
		byPerson,
		totals,
		stageOf,
		money,
		exchangeOf,
		personName,
		STAGES,
		STAGE_LABEL,
		STAGE_COLOUR,
		SHORT,
		LAST_YEAR
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */

	const live = $derived(tracker.tracked.filter((g) => stageOf(g) !== 'given'));
	const givenNow = $derived(tracker.tracked.filter((g) => stageOf(g) === 'given'));
	const people = $derived(byPerson(live));
	const all = $derived(totals(tracker.tracked));

	let editing = $state(/** @type {Gift | null} */ (null));
	let adding = $state(/** @type {string | null} */ (null));
	let showGiven = $state(false);

	/** Hold a chip to open the sheet instead of advancing. */
	let holdTimer = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined);
	let held = false;
	/** @param {Gift} g */
	function down(g) {
		held = false;
		holdTimer = setTimeout(() => {
			held = true;
			editing = g;
		}, 450);
	}
	/** @param {Gift} g */
	function up(g) {
		clearTimeout(holdTimer);
		if (!held) tracker.advance(g);
	}

	/** @param {Gift} g */
	const meta = (g) =>
		tracker.masked
			? SHORT[g.exchange]
			: [
					g.kind === 'maybe' ? 'Maybe' : g.kind === 'offlist' ? 'Not on their list' : '',
					g.copy,
					SHORT[g.exchange],
					g.spent !== null ? `${money(g.spent)} spent` : g.est !== null ? `~${money(g.est)}` : '',
					g.note && `“${g.note}”`
				]
					.filter(Boolean)
					.join(' · ');

	/** @param {Gift[]} gifts */
	function spendLine(gifts) {
		const t = totals(gifts);
		if (tracker.masked) return `${t.count} to do`;
		return `~${money(t.est)} planned · ${money(t.spent)} spent so far`;
	}
</script>

<p class="mx-4 mt-3 text-[13.5px] font-semibold text-soft">
	{all.by.wrapped + all.by.given} of {all.count} wrapped or given{tracker.masked
		? ''
		: ` · ${money(all.spent)} spent of ~${money(all.est)}`}
</p>

{#each people as p (p.key)}
	{@const ss = p.gifts.every((g) => exchangeOf(g.exchange).kind === 'assigned')}
	<section aria-label="For {tracker.who(p.gifts[0])}">
		<div class="mx-4 mt-4 mb-2 flex items-center gap-2.5">
			<Avatar name={ss && tracker.masked ? '?' : p.name} />
			<div class="min-w-0 flex-1">
				<h2 class="truncate text-[17px] font-extrabold">
					{tracker.who(p.gifts[0])}
					{#if ss}<span class="ml-1 rounded-full bg-ink px-2 py-px align-middle text-[11px] font-bold text-sun">Secret Santa</span>{/if}
				</h2>
				<p class="text-[13.5px] font-medium text-soft">{spendLine(p.gifts)}</p>
			</div>
		</div>
		<ListCard label="Giving to {p.name}">
			{#each p.gifts as g (g.id)}
				{@const stage = stageOf(g)}
				<li class="flex items-center gap-2 py-2 pr-2 pl-4">
					<span class="min-w-0 flex-1">
						<ListRowText name={tracker.label(g)} meta={meta(g)} />
					</span>
					<button
						type="button"
						disabled={tracker.masked}
						class={[
							'flex-none rounded-full px-3 py-1 text-[13px] font-extrabold select-none',
							g.kind === 'maybe' ? 'border-2 border-dashed border-ink' : 'edge-thin'
						]}
						style:background={STAGE_COLOUR[stage]}
						style:-webkit-touch-callout="none"
						aria-label="{STAGE_LABEL[stage]}: tap for next stage, hold to choose"
						onpointerdown={() => down(g)}
						onpointerup={() => up(g)}
						onpointerleave={() => clearTimeout(holdTimer)}
						oncontextmenu={(e) => e.preventDefault()}>{g.kind === 'maybe' && stage === 'planned' ? 'Maybe' : STAGE_LABEL[stage]}</button
					>
					{#if !tracker.masked}
						<button
							type="button"
							class="grid size-8 flex-none place-items-center rounded-full"
							aria-label="More for {g.name}"
							onclick={() => (editing = g)}><IconDots size={18} stroke={2.5} /></button
						>
					{/if}
				</li>
			{/each}
			{#if !tracker.masked}
				<li>
					<button
						type="button"
						class="flex w-full items-center gap-1.5 py-2.5 pl-4 text-left text-[14.5px] font-bold text-soft"
						onclick={() => (adding = p.key)}
						><IconPlus size={16} stroke={2.5} /> something not on {p.name}’s list</button
					>
				</li>
			{/if}
		</ListCard>
	</section>
{/each}

{#if tracker.maybes === 'separate' && tracker.maybeList.length}
	<SectionTitle title="Maybe" count={tracker.maybeList.length} />
	<ListCard label="Maybe">
		{#each tracker.maybeList as m (m.id)}
			<li class="flex items-center gap-2 py-2.5 pr-3 pl-4">
				<span class="min-w-0 flex-1">
					<ListRowText
						name={tracker.label(m)}
						meta={tracker.masked ? '' : `for ${personName(m.person)} · ~${money(m.est)}`}
					/>
				</span>
				{#if !tracker.masked}
					<Button variant="outline" size="sm" onclick={() => tracker.claimMaybe(m)}>Claim</Button>
				{/if}
			</li>
		{/each}
	</ListCard>
{/if}

<FoldButton
	label="Given · {givenNow.length + LAST_YEAR.length}"
	open={showGiven}
	ontoggle={() => (showGiven = !showGiven)}
/>
{#if showGiven}
	<ListCard label="Given">
		{#each givenNow as g (g.id)}
			<li class="flex items-center gap-2 py-2.5 pr-3 pl-4">
				<span class="min-w-0 flex-1"
					><ListRowText name={tracker.label(g)} meta="for {tracker.who(g)} · this year" /></span
				>
				{#if !tracker.masked}
					<button type="button" class="text-sm font-bold underline" onclick={() => tracker.setStage(g, 'wrapped')}>Not yet</button>
				{/if}
			</li>
		{/each}
		{#each LAST_YEAR as h (h.id)}
			<li class="py-2.5 pr-3 pl-4">
				<ListRowText
					name={tracker.masked ? 'A gift' : h.name}
					meta="for {personName(h.person)} · Christmas 2025{h.note && !tracker.masked ? ` · ${h.note}` : ''}"
				/>
			</li>
		{/each}
	</ListCard>
{/if}

{#if editing}
	{@const g = editing}
	<Sheet title={g.name} onclose={() => (editing = null)}>
		<p class="-mt-2 text-sm font-semibold text-soft">
			For {personName(g.person)} · {exchangeOf(g.exchange).name}{g.copy ? ` · ${g.copy}` : ''}
		</p>
		<div class="flex flex-col gap-1.5" role="radiogroup" aria-label="Stage">
			{#each STAGES as s (s)}
				{@const on = stageOf(g) === s}
				<button
					type="button"
					role="radio"
					aria-checked={on}
					class={['flex items-center justify-between rounded-full px-4 py-2 text-left font-extrabold', on ? 'edge-chunky shadow-pop-sm' : 'edge-thin']}
					style:background={on ? STAGE_COLOUR[s] : 'var(--color-card)'}
					onclick={() => tracker.setStage(g, s)}
					>{STAGE_LABEL[s]}{#if on}<span>✓</span>{/if}</button
				>
			{/each}
		</div>
		<div class="flex gap-2">
			<label class="flex flex-1 flex-col gap-1 text-sm font-bold"
				>Estimate
				<input class="field w-full bg-paper" value={money(g.est)} disabled /></label
			>
			<label class="flex flex-1 flex-col gap-1 text-sm font-bold"
				>Actually spent
				<input
					class="field w-full"
					inputmode="decimal"
					placeholder="$"
					value={g.spent ?? ''}
					onchange={(e) => tracker.setSpent(g, e.currentTarget.value)}
				/></label
			>
		</div>
		<label class="flex flex-col gap-1 text-sm font-bold"
			>Note (only you)
			<textarea
				class="field"
				rows="2"
				value={g.note}
				onchange={(e) => tracker.setNote(g, e.currentTarget.value)}
			></textarea></label
		>
		{#if g.kind === 'maybe'}
			<Button variant="outline" onclick={() => tracker.claimMaybe(g)}>Claim it on their list</Button>
		{/if}
	</Sheet>
{/if}

{#if adding}
	<AddOffListSheet person={adding} onclose={() => (adding = null)} />
{/if}
