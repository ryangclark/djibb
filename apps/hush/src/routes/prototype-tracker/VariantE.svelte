<script>
	// PROTOTYPE (GH #226), variant E, round 2: the user's paper list. A
	// plain column per person in the giver's own order, one short line per
	// gift: a stage mark and the name. Not sure yet? It ends in "?", at the
	// end of the same list. Everything else (stage picker, note, link, "also
	// for…") is a tap away.
	//
	//   By person  two columns at a time, swiped; where you type.
	//   Everyone   the whole sheet of paper: four short columns across.
	//   By stage   the same gifts in variant B's columns.
	//
	// People in no Exchange (a partner, a mom) are here too. A countdown
	// sticker narrows it to one Exchange.
	import { tick } from 'svelte';
	import IconArrowDown from '@tabler/icons-svelte/icons/arrow-down';
	import IconArrowUp from '@tabler/icons-svelte/icons/arrow-up';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import Button from '$lib/components/ui/Button.svelte';
	import DateSticker from '$lib/components/ui/DateSticker.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import StageMark from './StageMark.svelte';
	import VariantB from './VariantB.svelte';
	import {
		tracker,
		stageOf,
		daysTo,
		exchangeOf,
		kindTag,
		personName,
		planVerb,
		EXCHANGES,
		STAGES,
		STAGE_LABEL,
		SHORT
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */
	/** @typedef {import('./tracker.svelte.js').Person} Person */

	const VIEWS = /** @type {const} */ ([
		['person', 'By person'],
		['everyone', 'Everyone'],
		['stage', 'By stage']
	]);
	let by = $state(/** @type {'person' | 'everyone' | 'stage'} */ ('person'));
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
				const plans = mine.filter((g) => g.kind !== 'maybe');
				// One list: plans, then the ones with a "?".
				return { p, plans, rows: [...plans, ...mine.filter((g) => g.kind === 'maybe')] };
			})
	);

	/** "2 of 3 bought", then "1 of 3 wrapped" once they're all bought. @param {Gift[]} plans */
	function progress(plans) {
		if (!plans.length) return 'Nothing yet';
		const bought = plans.filter((g) => stageOf(g) !== 'planned').length;
		if (bought < plans.length) return `${bought} of ${plans.length} bought`;
		const wrapped = plans.filter((g) => ['wrapped', 'given'].includes(stageOf(g))).length;
		return `${wrapped} of ${plans.length} wrapped`;
	}

	/** @param {Gift} g */
	const nameOf = (g) =>
		g.kind === 'maybe' ? (tracker.masked ? 'An idea' : `${g.name}?`) : tracker.label(g);
	/** @param {Person} p */
	const colourOf = (p) =>
		tracker.masked && tracker.whoIs(p) !== p.name ? 'var(--color-card)' : p.colour;

	// Chips and columns stay in step: a tap jumps, a swipe lights the chip.
	/** @type {HTMLDivElement | undefined} */
	let board = $state();
	/** @type {HTMLDivElement | undefined} */
	let chips = $state();
	/** The column at the left edge, and the one a chip tap asked for. */
	let at = $state(0);
	let asked = $state(/** @type {number | null} */ (null));
	const current = $derived(Math.min(asked ?? at, columns.length - 1));

	/** @param {number} i */
	const leftOf = (i) => {
		const col = /** @type {HTMLElement | undefined} */ (board?.children[i]);
		return col && board
			? col.getBoundingClientRect().left - board.getBoundingClientRect().left + board.scrollLeft - 12
			: 0;
	};
	/** @param {number} i @param {ScrollBehavior} [behavior] */
	function jump(i, behavior = 'smooth') {
		asked = i;
		board?.scrollTo({ left: leftOf(i), behavior });
		// Deep in a long column, a short one would open off the top.
		const top = (board?.getBoundingClientRect().top ?? 0) - 100;
		if (top < 0) window.scrollBy({ top, behavior });
	}
	function onScroll() {
		if (!board) return;
		let near = 0;
		for (let i = 0; i < columns.length; i++) {
			if (Math.abs(leftOf(i) - board.scrollLeft) < Math.abs(leftOf(near) - board.scrollLeft)) near = i;
		}
		at = near;
	}
	$effect(() => {
		const chip = /** @type {HTMLElement | undefined} */ (chips?.children[current]);
		if (chip && chips) {
			chips.scrollTo({ left: chip.offsetLeft - chips.clientWidth / 2 + chip.clientWidth / 2, behavior: 'smooth' });
		}
	});

	/** From the whole sheet to one person's column, ready to type. @param {Person} p */
	async function openPerson(p) {
		by = 'person';
		await tick();
		document.getElementById(`add-${p.key}`)?.focus({ preventScroll: true });
		jump(columns.findIndex((c) => c.p.key === p.key), 'instant');
	}

	let undo = $state.raw(/** @type {{ key: number, message: string, run: () => void } | null} */ (null));
	let undoKey = 0;
	/** @param {string} message @param {() => void} run */
	const offerUndo = (message, run) => (undo = { key: ++undoKey, message, run });

	/** One tap on the mark: an idea becomes a plan; a plan moves on a stage. @param {Gift} g */
	function tapMark(g) {
		const back = tracker.undoFor(g);
		if (g.kind === 'maybe') {
			tracker.claimMaybe(g);
			offerUndo(`${g.itemId ? 'Claimed' : 'Planned'}: ${g.name}`, back);
			return;
		}
		const to = STAGES[STAGES.indexOf(stageOf(g)) + 1];
		if (!to) return void (editing = g);
		tracker.setStage(g, to);
		offerUndo(`${STAGE_LABEL[to]}: ${g.name}`, back);
	}
	/** @param {Gift} g */
	const markLabel = (g) => {
		if (g.kind === 'maybe') return `${planVerb(g)}: ${g.name}`;
		const to = STAGES[STAGES.indexOf(stageOf(g)) + 1];
		return `${g.name} is ${STAGE_LABEL[stageOf(g)]}.${to ? ` Mark ${STAGE_LABEL[to]}` : ''}`;
	};

	/** What's being typed at the foot of each column. @type {Record<string, string>} */
	let drafts = $state({});
	/** Enter adds it and the line is ready for the next. "Hat?" is an idea. @param {SubmitEvent} event @param {Person} p */
	function add(event, p) {
		event.preventDefault();
		const typed = (drafts[p.key] ?? '').trim();
		const name = typed.replace(/\s*\?+$/, '');
		if (!name) return;
		tracker.addOffList({
			person: p.key,
			exchange: only ?? p.exchanges[0] ?? 'none',
			name,
			idea: name !== typed
		});
		drafts[p.key] = '';
	}

	let editing = $state(/** @type {Gift | null} */ (null));
	let sharing = $state(false);
	/** @type {Sheet | undefined} */
	let giftSheet = $state();
	/** The same thing for someone else: a separate gift, starting at Planned. @param {Gift} g @param {Person} p */
	function alsoFor(g, p) {
		const copy = tracker.addOffList({
			person: p.key,
			exchange: p.exchanges[0] ?? 'none',
			name: g.name,
			est: g.est,
			idea: g.kind === 'maybe'
		});
		giftSheet?.close();
		offerUndo(`Also for ${p.name}: ${g.name}`, () => void tracker.remove(copy));
	}
	/** @param {Gift} g */
	function remove(g) {
		giftSheet?.close();
		offerUndo(`Removed: ${g.name}`, tracker.remove(g));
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
		openPerson(tracker.people[tracker.people.length - 1]);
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
				asked = null;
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
	<div class="flex flex-1 rounded-full edge-thin bg-card p-0.5" role="radiogroup" aria-label="View">
		{#each VIEWS as [key, label] (key)}
			<button
				type="button"
				role="radio"
				aria-checked={by === key}
				class={['flex-1 rounded-full py-1.5 text-[13px] font-extrabold whitespace-nowrap', by === key && 'bg-ink text-sun']}
				onclick={() => (by = key)}>{label}</button
			>
		{/each}
	</div>
	{#if by !== 'stage'}
		<Button variant="outline" size="sm" class="px-3 py-1.5 text-[13px]" onclick={() => (ordering = true)}>Reorder</Button>
	{/if}
</div>

{#if by === 'stage'}
	<VariantB exchange={only} ideas />
{:else if by === 'everyone'}
	<!-- The sheet of paper: four across, names on top, plain lists under them. -->
	<div class="mx-3 mt-3 grid grid-cols-4 gap-y-4 rounded-card border-[1.5px] border-line bg-card px-1 py-3">
		{#each columns as { p, plans, rows }, i (p.key)}
			<section class={['min-w-0 px-1.5', i % 4 && 'border-l border-hair']} aria-label={tracker.whoIs(p)}>
				<h2>
					<button
						type="button"
						class="block w-full rounded-lg px-1.5 py-1 text-left text-[13.5px] leading-tight font-extrabold break-words"
						style:background={colourOf(p)}
						onclick={() => openPerson(p)}>{tracker.whoIs(p)}</button
					>
				</h2>
				{#if tracker.total(plans)}<p class="mt-0.5 px-1 text-[11.5px] font-bold text-soft">{tracker.total(plans)}</p>{/if}
				<ul class="mt-1">
					{#each rows as g (g.id)}
						<li>
							<button
								type="button"
								disabled={tracker.masked}
								class={[
									'flex w-full items-start gap-1 py-1 text-left text-[12px] leading-tight font-medium',
									(g.kind === 'maybe' || g.done.given) && 'text-soft'
								]}
								aria-label="{nameOf(g)}, {g.kind === 'maybe' ? 'idea' : STAGE_LABEL[stageOf(g)]}"
								onclick={() => (editing = g)}
							>
								<span class="mt-px"><StageMark stage={stageOf(g)} idea={g.kind === 'maybe'} size={12} /></span>
								<span class="min-w-0">
									<span class="line-clamp-2 break-words hyphens-auto" lang="en">{nameOf(g)}</span>
									{#if tracker.price(g)}<span class="text-[11px] text-soft">{tracker.price(g)}</span>{/if}
								</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if !tracker.masked}
					<button type="button" class="grid h-8 w-full place-items-center text-soft" aria-label="Add a gift for {p.name}" onclick={() => openPerson(p)}><IconPlus size={15} stroke={2.5} /></button>
				{/if}
			</section>
		{/each}
	</div>
	{@render legend()}
{:else}
	<div class="sticky top-[var(--proto-top)] z-[5] bg-paper/95 pt-2.5 pb-2 backdrop-blur">
		<div bind:this={chips} class="relative flex gap-1.5 overflow-x-auto px-3" style:scrollbar-width="none">
			{#each columns as c, i (c.p.key)}
				<button
					type="button"
					aria-current={i === current ? 'true' : undefined}
					class="flex-none rounded-full px-3 py-1.5 text-[13.5px] font-extrabold whitespace-nowrap"
					style:border="1.5px solid var(--color-ink)"
					style:background={i === current ? 'var(--color-ink)' : colourOf(c.p)}
					style:color={i === current ? 'var(--color-sun)' : undefined}
					onclick={() => jump(i)}>{tracker.whoIs(c.p)}</button
				>
			{/each}
			{#if !tracker.masked}
				<button
					type="button"
					class="flex flex-none items-center gap-1 rounded-full border-2 border-dashed border-ink px-3 py-1 text-[13.5px] font-bold whitespace-nowrap"
					onclick={() => (adding = true)}><IconPlus size={15} stroke={2.5} /> Add a person</button
				>
			{/if}
		</div>
	</div>

	<div
		bind:this={board}
		onscroll={onScroll}
		onpointerdown={() => (asked = null)}
		onwheel={() => (asked = null)}
		role="group"
		aria-label="People"
		class="relative flex snap-x snap-mandatory items-start gap-2 overflow-x-auto scroll-px-3 px-3 pt-1 pb-2"
		style:scrollbar-width="none"
	>
		{#each columns as { p, plans, rows } (p.key)}
			<section class="w-[calc(50%-1.1rem)] flex-none snap-start overflow-hidden rounded-card border-[1.5px] border-line bg-card" aria-label={tracker.whoIs(p)}>
				<header class="px-3 pt-2 pb-1.5 leading-tight" style:background={colourOf(p)}>
					<h2 class="truncate text-[17px] font-extrabold">{tracker.whoIs(p)}</h2>
					<p class="truncate text-[12px] font-semibold">
						{progress(plans)}{tracker.total(plans) && ` · ${tracker.total(plans)}`}
					</p>
					<!-- Blank for someone in no Exchange, so the lists still line up. -->
					<p class="h-4 truncate text-[11.5px] font-medium">{p.exchanges.map((e) => SHORT[e]).join(' · ')}</p>
				</header>
				<ul class="[&>li]:border-b [&>li]:border-hair">
					{#each rows as g (g.id)}
						<li class="flex items-center">
							<button
								type="button"
								disabled={tracker.masked}
								class="grid h-9 w-9 flex-none place-items-center"
								aria-label={markLabel(g)}
								onclick={() => tapMark(g)}><StageMark stage={stageOf(g)} idea={g.kind === 'maybe'} /></button
							>
							<button
								type="button"
								disabled={tracker.masked}
								class={[
									'flex h-9 min-w-0 flex-1 items-center gap-1 pr-2 text-left text-[14.5px] font-semibold',
									(g.kind === 'maybe' || g.done.given) && 'text-soft'
								]}
								onclick={() => (editing = g)}
							>
								<!-- The "?" and "1/2" stay put when a long name is cut short. -->
								<span class="flex min-w-0"
									><span class="truncate">{g.kind === 'maybe' ? nameOf(g).replace(/\?$/, '') : nameOf(g)}</span
									>{#if g.kind === 'maybe' && !tracker.masked}<span>?</span>{/if}</span
								>
								{#if g.copy && !tracker.masked}<span class="flex-none text-[12px] text-soft">{g.copy.replace(' of ', '/')}</span>{/if}
								{#if tracker.price(g)}<span class="ml-auto flex-none text-[12px] text-soft">{tracker.price(g)}</span>{/if}
							</button>
						</li>
					{/each}
				</ul>
				{#if !tracker.masked}
					<form onsubmit={(e) => add(e, p)}>
						<input
							id="add-{p.key}"
							class="h-10 w-full scroll-mb-44 bg-transparent pr-2 pl-9 text-base font-medium placeholder:text-soft/70 focus-visible:outline-offset-[-3px]"
							placeholder="Add…"
							aria-label="Add a gift for {p.name}; end with ? for an idea"
							autocomplete="off"
							enterkeyhint="enter"
							bind:value={drafts[p.key]}
						/>
					</form>
				{/if}
			</section>
		{/each}
		<!-- Room for the last person to reach the left edge too. -->
		<div class="w-[calc(50%-1.1rem)] flex-none" aria-hidden="true"></div>
	</div>
	{@render legend()}
{/if}

{#snippet legend()}
	<p class="mx-4 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-semibold text-soft">
		{#each STAGES as s (s)}
			<span class="flex items-center gap-1"><StageMark stage={s} size={12} /> {STAGE_LABEL[s]}</span>
		{/each}
		<span class="flex items-center gap-1"><StageMark stage="planned" idea size={12} /> Not sure? End it with “?”</span>
	</p>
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

{#if editing && !tracker.masked}
	{@const g = editing}
	<Sheet
		bind:this={giftSheet}
		title={nameOf(g)}
		onclose={() => {
			editing = null;
			sharing = false;
		}}
	>
		<p class="-mt-2 text-sm font-semibold text-soft">
			{[
				`For ${personName(g.person)}`,
				SHORT[g.exchange] && exchangeOf(g.exchange).name,
				kindTag(g),
				g.copy,
				tracker.price(g)
			]
				.filter(Boolean)
				.join(' · ')}
		</p>
		{#if g.kind === 'maybe'}
			<Button wide onclick={() => tracker.claimMaybe(g)}>{planVerb(g)}</Button>
		{:else}
			<div class="flex rounded-2xl edge-thin p-0.5" role="radiogroup" aria-label="Stage">
				{#each STAGES as s (s)}
					{@const on = stageOf(g) === s}
					<button
						type="button"
						role="radio"
						aria-checked={on}
						class={['flex flex-1 flex-col items-center gap-1 rounded-xl py-2 text-[12px] font-extrabold', on && 'bg-sun']}
						onclick={() => tracker.setStage(g, s)}><StageMark stage={s} /> {STAGE_LABEL[s]}</button
					>
				{/each}
			</div>
		{/if}
		<textarea
			class="field"
			rows="2"
			aria-label="Note, only you see it"
			placeholder="A note, just for you"
			value={g.note}
			onchange={(e) => tracker.setNote(g, e.currentTarget.value)}
		></textarea>
		{#if g.link}
			<a href={g.link} target="_blank" rel="noreferrer" class="flex items-center gap-1.5 text-[15px] font-bold underline"
				><IconExternalLink size={17} stroke={2.25} aria-hidden="true" /> Link from their list</a
			>
		{/if}
		{#if sharing}
			<div class="flex flex-wrap gap-1.5" role="group" aria-label="Also for">
				{#each tracker.people.filter((p) => p.key !== g.person) as p (p.key)}
					{@const has = tracker.gifts.some((x) => x.person === p.key && x.name === g.name)}
					<button
						type="button"
						disabled={has}
						class="rounded-full edge-thin px-3 py-1.5 text-sm font-extrabold disabled:opacity-50"
						style:background={p.colour}
						onclick={() => alsoFor(g, p)}>{p.name}{has ? ' ✓' : ''}</button
					>
				{/each}
			</div>
		{:else}
			<div class="flex gap-2">
				<Button variant="outline" size="sm" class="py-1.5" onclick={() => (sharing = true)}>Also for…</Button>
				{#if !g.itemId}
					<Button variant="outline" size="sm" tone="warn" class="py-1.5" onclick={() => remove(g)}>Remove</Button>
				{/if}
			</div>
		{/if}
	</Sheet>
{/if}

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
