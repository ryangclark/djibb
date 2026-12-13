<script>
	// PROTOTYPE (GH #226), variant E, round 2: B's board turned on its side.
	// One column per person, in the giver's own order, the way the user did
	// their check-in on paper: what's planned or bought, then ideas. People
	// in no Exchange (a partner, a mom) are here too. "By stage" shows the
	// same gifts in B's columns. A countdown sticker narrows it to one Exchange.
	import { tick } from 'svelte';
	import IconArrowDown from '@tabler/icons-svelte/icons/arrow-down';
	import IconArrowLeft from '@tabler/icons-svelte/icons/arrow-left';
	import IconArrowRight from '@tabler/icons-svelte/icons/arrow-right';
	import IconArrowUp from '@tabler/icons-svelte/icons/arrow-up';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import Button from '$lib/components/ui/Button.svelte';
	import DateSticker from '$lib/components/ui/DateSticker.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import VariantB from './VariantB.svelte';
	import {
		tracker,
		stageOf,
		money,
		daysTo,
		kindTag,
		planVerb,
		EXCHANGES,
		STAGES,
		STAGE_LABEL,
		STAGE_COLOUR,
		SHORT
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */
	/** @typedef {import('./tracker.svelte.js').Person} Person */

	const VIEWS = /** @type {const} */ (['person', 'stage']);
	let by = $state(/** @type {'person' | 'stage'} */ ('person'));
	/** The Exchange a sticker has narrowed it to. */
	let only = $state(/** @type {string | null} */ (null));
	const soonest = [...EXCHANGES].sort((a, b) => (a.date < b.date ? -1 : 1));

	const columns = $derived(
		tracker.people
			.filter((p) => !only || p.exchanges.includes(only))
			.map((p) => {
				const mine = tracker.gifts.filter(
					(g) => g.person === p.key && (!only || g.exchange === only)
				);
				const gifts = mine.filter((g) => g.kind !== 'maybe');
				return { p, gifts, ideas: mine.filter((g) => g.kind === 'maybe') };
			})
	);

	/** "2 of 3 bought", then "All 3 bought · 1 wrapped". @param {Gift[]} gifts */
	function progress(gifts) {
		if (!gifts.length) return 'Nothing planned yet';
		const bought = gifts.filter((g) => stageOf(g) !== 'planned').length;
		if (bought < gifts.length) return `${bought} of ${gifts.length} bought`;
		const wrapped = gifts.filter((g) => ['wrapped', 'given'].includes(stageOf(g))).length;
		return `All bought · ${wrapped} of ${gifts.length} wrapped`;
	}

	/** @param {Person} p */
	const from = (p) => p.exchanges.map((e) => SHORT[e]).join(' · ');
	/** @param {Person} p */
	const colourOf = (p) =>
		tracker.masked && tracker.whoIs(p) !== p.name ? 'var(--color-card)' : p.colour;

	// Chips and columns stay in step: a tap jumps, a swipe lights the chip.
	/** @type {HTMLDivElement | undefined} */
	let board = $state();
	/** @type {HTMLDivElement | undefined} */
	let chips = $state();
	let at = $state(0);
	const current = $derived(Math.min(at, columns.length - 1));

	/** @param {number} i */
	const leftOf = (i) => {
		const col = /** @type {HTMLElement | undefined} */ (board?.children[i]);
		return col && board
			? col.getBoundingClientRect().left - board.getBoundingClientRect().left + board.scrollLeft - 12
			: 0;
	};
	/** @param {number} i */
	function jump(i) {
		board?.scrollTo({ left: leftOf(i), behavior: 'smooth' });
		// Deep in a long column, a short one would open off the top.
		const top = (board?.getBoundingClientRect().top ?? 0) - 100;
		if (top < 0) window.scrollBy({ top, behavior: 'smooth' });
	}
	function onScroll() {
		if (!board) return;
		const end = board.scrollLeft >= board.scrollWidth - board.clientWidth - 4;
		let near = 0;
		for (let i = 0; i < columns.length; i++) {
			if (Math.abs(leftOf(i) - board.scrollLeft) < Math.abs(leftOf(near) - board.scrollLeft)) near = i;
		}
		at = end ? columns.length - 1 : near;
	}
	$effect(() => {
		const chip = /** @type {HTMLElement | undefined} */ (chips?.children[current]);
		if (chip && chips) {
			chips.scrollTo({ left: chip.offsetLeft - chips.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' });
		}
	});

	let undo = $state.raw(/** @type {{ key: number, message: string, run: () => void } | null} */ (null));
	let undoKey = 0;
	/** @param {Gift} g @param {string} message @param {() => void} run */
	function doing(g, message, run) {
		const back = tracker.undoFor(g);
		run();
		undo = { key: ++undoKey, message, run: back };
	}
	/** @param {Gift} g @param {number} step */
	function move(g, step) {
		const to = STAGES[STAGES.indexOf(stageOf(g)) + step];
		if (to) doing(g, `${STAGE_LABEL[to]}: ${g.name}`, () => tracker.setStage(g, to));
	}

	/** Quick adds, one draft per column and part. @type {Record<string, string>} */
	let drafts = $state({});
	/** @param {SubmitEvent} event @param {Person} p @param {boolean} idea */
	function add(event, p, idea) {
		event.preventDefault();
		const key = `${p.key}-${idea}`;
		const name = (drafts[key] ?? '').trim();
		if (!name) return;
		tracker.addOffList({ person: p.key, exchange: only ?? p.exchanges[0] ?? 'none', name, idea });
		drafts[key] = '';
	}

	let ordering = $state(false);
	let adding = $state(false);
	let newName = $state('');
	/** @type {Sheet | undefined} */
	let addSheet = $state();
	/** @param {SubmitEvent} event */
	async function addPerson(event) {
		event.preventDefault();
		if (!newName.trim()) return;
		tracker.addPerson(newName.trim());
		newName = '';
		only = null;
		addSheet?.close();
		await tick();
		jump(columns.length - 1);
	}
</script>

<!-- D's countdown stickers, small. Tap one for just that Exchange. -->
<div class="flex gap-2 overflow-x-auto px-3 pt-3.5 pb-1" style:scrollbar-width="none" role="group" aria-label="Show one exchange">
	{#each soonest as e (e.id)}
		<button
			type="button"
			aria-pressed={only === e.id}
			class={[
				'flex flex-none items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-left leading-tight',
				only === e.id ? 'bg-ink text-sun' : 'text-ink',
				only && only !== e.id && 'opacity-50'
			]}
			onclick={() => {
				only = only === e.id ? null : e.id;
				at = 0;
				board?.scrollTo({ left: 0 });
			}}
		>
			<span style:zoom="0.62"><DateSticker date={e.date} decorative /></span>
			<span>
				<span class="block text-[13px] font-extrabold">{SHORT[e.id]}</span>
				<span class="block text-[11.5px] font-semibold">{daysTo(e.date)} days</span>
			</span>
		</button>
	{/each}
</div>

<div class="mx-3 mt-2 flex items-center gap-2">
	<div class="flex flex-1 rounded-full edge-thin bg-card p-0.5" role="radiogroup" aria-label="Columns">
		{#each VIEWS as k (k)}
			<button
				type="button"
				role="radio"
				aria-checked={by === k}
				class={['flex-1 rounded-full py-1.5 text-sm font-extrabold', by === k && 'bg-ink text-sun']}
				onclick={() => (by = k)}>{k === 'person' ? 'By person' : 'By stage'}</button
			>
		{/each}
	</div>
	{#if by === 'person'}
		<Button variant="outline" size="sm" class="py-1.5" onclick={() => (ordering = true)}>Reorder</Button>
	{/if}
</div>

{#if by === 'stage'}
	<VariantB exchange={only} ideas />
{:else}
	<div class="sticky top-[var(--proto-top)] z-[5] bg-paper/95 pt-2.5 pb-2 backdrop-blur">
		<div bind:this={chips} class="relative flex gap-1.5 overflow-x-auto px-3" style:scrollbar-width="none">
			{#each columns as c, i (c.p.key)}
				<button
					type="button"
					aria-current={i === current ? 'true' : undefined}
					class={[
						'flex-none rounded-full px-3.5 py-2 text-sm font-extrabold whitespace-nowrap',
						i === current ? 'bg-ink text-sun' : 'edge-thin'
					]}
					style:border={i === current ? '1.5px solid var(--color-ink)' : undefined}
					style:background={i === current ? undefined : colourOf(c.p)}
					onclick={() => jump(i)}>{tracker.whoIs(c.p)}</button
				>
			{/each}
			{#if !tracker.masked}
				<button
					type="button"
					class="flex flex-none items-center gap-1 rounded-full border-2 border-dashed border-ink px-3 py-1.5 text-sm font-bold whitespace-nowrap"
					onclick={() => (adding = true)}><IconPlus size={15} stroke={2.5} /> Add a person</button
				>
			{/if}
		</div>
	</div>

	<div
		bind:this={board}
		onscroll={onScroll}
		class="relative flex snap-x snap-mandatory items-start gap-3 overflow-x-auto scroll-px-3 px-3 pt-1 pb-4"
		style:scrollbar-width="none"
	>
		{#each columns as { p, gifts, ideas } (p.key)}
			<section class="w-[82%] flex-none snap-start" aria-label={tracker.whoIs(p)}>
				<header class="mb-2 rounded-2xl edge-bold px-3.5 py-2 shadow-pop-sm" style:background={colourOf(p)}>
					<div class="flex items-baseline justify-between gap-2">
						<h2 class="truncate text-lg font-extrabold">{tracker.whoIs(p)}</h2>
						{#if from(p)}<span class="flex-none text-[12px] font-semibold">{from(p)}</span>{/if}
					</div>
					<p class="text-[13px] font-semibold">{progress(gifts)}</p>
				</header>

				<ul class="flex flex-col gap-2" aria-label="Planned and bought">
					{#each gifts as g (g.id)}
						{@const stage = stageOf(g)}
						{@const next = STAGES[STAGES.indexOf(stage) + 1]}
						<li class="rounded-2xl border-[1.5px] border-line bg-card p-2.5 pl-3">
							<p class="line-clamp-2 font-semibold">{tracker.label(g)}</p>
							{#if !tracker.masked}
								<p class="text-[12.5px] font-medium text-soft">
									{[
										g.copy,
										p.exchanges.length > 1 && !only && SHORT[g.exchange],
										kindTag(g),
										g.spent !== null ? money(g.spent) : g.est !== null ? `~${money(g.est)}` : ''
									]
										.filter(Boolean)
										.join(' · ')}
								</p>
								{#if g.note}<p class="truncate text-[12.5px] text-soft italic">“{g.note}”</p>{/if}
							{/if}
							<div class="mt-1.5 flex items-center gap-1">
								<span class="rounded-full edge-thin px-2.5 py-0.5 text-[12px] font-extrabold" style:background={STAGE_COLOUR[stage]}>{STAGE_LABEL[stage]}</span>
								{#if !tracker.masked}
									{#if stage !== 'planned'}
										<button type="button" class="grid size-9 place-items-center rounded-full text-soft" aria-label="Move {g.name} back" onclick={() => move(g, -1)}><IconArrowLeft size={15} stroke={2.5} /></button>
									{/if}
									{#if next}
										<button
											type="button"
											class="ml-auto flex min-h-9 items-center gap-1 rounded-full edge-bold px-3 text-[13px] font-extrabold"
											style:background={STAGE_COLOUR[next]}
											aria-label="Move {g.name} to {STAGE_LABEL[next]}"
											onclick={() => move(g, 1)}><IconArrowRight size={15} stroke={2.5} /> {STAGE_LABEL[next]}</button
										>
									{/if}
								{/if}
							</div>
						</li>
					{/each}
					{#if !tracker.masked}<li>{@render quickAdd(p, false)}</li>{/if}
				</ul>

				{#if ideas.length || !tracker.masked}
					<h3 class="mt-4 mb-1.5 ml-1 text-[15px] font-extrabold">Ideas{ideas.length ? ` · ${ideas.length}` : ''}</h3>
					<ul class="rounded-2xl border-2 border-dashed border-ink/40 px-3 py-1 [&>li+li]:border-t [&>li+li]:border-line" aria-label="Ideas">
						{#each ideas as g (g.id)}
							<li class="flex items-center gap-2 py-1.5">
								<span class="min-w-0 flex-1 leading-tight">
									<span class="line-clamp-2 text-[15px] font-semibold">{tracker.masked ? 'An idea' : g.name}</span>
									{#if !tracker.masked && (g.itemId || g.est !== null)}
										<span class="text-[12.5px] font-medium text-soft"
											>{[g.itemId && 'Maybe, from their list', g.est !== null && `~${money(g.est)}`].filter(Boolean).join(' · ')}</span
										>
									{/if}
								</span>
								{#if !tracker.masked}
									<button
										type="button"
										class="min-h-9 flex-none rounded-full edge-thin bg-card px-3 text-[13px] font-extrabold"
										aria-label="{planVerb(g)}: {g.name}"
										onclick={() => doing(g, `Planned: ${g.name}`, () => tracker.claimMaybe(g))}>{planVerb(g)}</button
									>
								{/if}
							</li>
						{/each}
						{#if !tracker.masked}<li>{@render quickAdd(p, true)}</li>{/if}
					</ul>
				{/if}
			</section>
		{/each}
		<div class="w-1 flex-none" aria-hidden="true"></div>
	</div>
{/if}

{#snippet quickAdd(/** @type {Person} */ p, /** @type {boolean} */ idea)}
	{@const key = `${p.key}-${idea}`}
	<form
		class={['flex items-center gap-1.5', !idea && 'rounded-2xl border-2 border-dashed border-ink/40 px-3']}
		onsubmit={(e) => add(e, p, idea)}
	>
		<IconPlus size={16} stroke={2.5} class="flex-none text-soft" aria-hidden="true" />
		<input
			class="min-w-0 flex-1 scroll-mb-44 bg-transparent py-2.5 text-base font-semibold placeholder:text-soft"
			placeholder={idea ? 'An idea' : 'A gift you’re planning'}
			aria-label={idea ? `Add an idea for ${p.name}` : `Add a planned gift for ${p.name}`}
			enterkeyhint="done"
			bind:value={drafts[key]}
		/>
		{#if drafts[key]?.trim()}<Button type="submit" variant="outline" size="sm">Add</Button>{/if}
	</form>
{/snippet}

<div class="pointer-events-none fixed inset-x-0 bottom-[var(--proto-bottom)] z-20 mx-auto flex max-w-md justify-center px-3.5">
	{#if undo}
		{#key undo.key}
			<div class="max-w-full">
				<UndoToast
					message={tracker.masked ? 'Done.' : undo.message}
					onundo={() => {
						undo?.run();
						undo = null;
					}}
					ondismiss={() => (undo = null)}
					ms={6000}
				/>
			</div>
		{/key}
	{/if}
</div>

{#if ordering}
	<Sheet title="Your order" onclose={() => (ordering = false)}>
		<ul class="[&>li+li]:border-t [&>li+li]:border-hair">
			{#each tracker.people as p, i (p.key)}
				<li class="flex items-center gap-1.5 py-1.5">
					<span class="size-4 flex-none rounded-full edge-thin" style:background={colourOf(p)}></span>
					<span class="min-w-0 flex-1 truncate font-bold">{tracker.whoIs(p)}</span>
					{#if i > 1}
						<button type="button" class="px-2 py-1.5 text-[13px] font-bold underline" aria-label="Put {tracker.whoIs(p)} first" onclick={() => tracker.movePerson(p.key, 0)}>First</button>
					{/if}
					<button type="button" class="grid size-9 place-items-center rounded-full edge-thin disabled:opacity-30" disabled={i === 0} aria-label="Move {tracker.whoIs(p)} up" onclick={() => tracker.movePerson(p.key, i - 1)}><IconArrowUp size={16} stroke={2.5} /></button>
					<button type="button" class="grid size-9 place-items-center rounded-full edge-thin disabled:opacity-30" disabled={i === tracker.people.length - 1} aria-label="Move {tracker.whoIs(p)} down" onclick={() => tracker.movePerson(p.key, i + 1)}><IconArrowDown size={16} stroke={2.5} /></button>
				</li>
			{/each}
		</ul>
	</Sheet>
{/if}

{#if adding}
	<Sheet bind:this={addSheet} title="Add a person" onclose={() => (adding = false)} onsubmit={addPerson}>
		<p class="text-[15px] font-medium text-soft">
			For someone who isn’t in an exchange. Only you see them, and they aren’t told.
		</p>
		<label class="flex flex-col gap-1 text-sm font-bold"
			>Name
			<!-- svelte-ignore a11y_autofocus -->
			<input class="field" bind:value={newName} autofocus /></label
		>
		<Button type="submit" wide>Add</Button>
	</Sheet>
{/if}
