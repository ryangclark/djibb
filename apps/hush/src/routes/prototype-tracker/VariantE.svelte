<script>
	// PROTOTYPE (GH #226), variant E, round 2: the user's paper list. A
	// plain column per person in the giver's own order, one short line per
	// gift: a stage mark and the name. Not sure yet? It ends in "?", at the
	// end of the same list. Everything else (stage picker, note, link, "also
	// for…") is a tap away.
	//
	//   Everyone   the whole sheet of paper: four short columns across.
	//   By person  two columns at a time, swiped; where you type.
	//   By stage   the same gifts in variant B's columns.
	//
	// People in no Exchange (a partner, a mom) are here too. Round 4 took
	// things away: the views sit behind one icon that never moves, one line
	// counts down to the next date (tap it for the rest, or to narrow to one
	// Exchange), and anything that explains itself waits behind Help.
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import { pushState } from '$app/navigation';
	import PersonPage from './PersonPage.svelte';
	import IconAdjustments from '@tabler/icons-svelte/icons/adjustments-horizontal';
	import IconCheck from '@tabler/icons-svelte/icons/check';
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';
	import IconArrowDown from '@tabler/icons-svelte/icons/arrow-down';
	import IconArrowUp from '@tabler/icons-svelte/icons/arrow-up';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import Button from '$lib/components/ui/Button.svelte';
	import DateSticker from '$lib/components/ui/DateSticker.svelte';
	import Menu from '$lib/components/ui/Menu.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import StageMark from './StageMark.svelte';
	import LockedGift from './LockedGift.svelte';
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
		['everyone', 'Everyone'],
		// Round 6: By person is gone from the menu (a person's page does its
		// job). Its code is left in place, unreachable, for this throwaway.
		['stage', 'By stage']
	]);
	const asked0 = page.url.searchParams.get('view');
	let by = $state(/** @type {'person' | 'everyone' | 'stage'} */ (asked0 === 'stage' ? 'stage' : 'everyone'));
	/** The Exchange it's narrowed to. */
	let only = $state(/** @type {string | null} */ (null));
	const soonest = EXCHANGES.filter((e) => daysTo(e.date) >= 0).sort((a, b) =>
		a.date < b.date ? -1 : 1
	);
	/** The one date on screen: the one it's narrowed to, or the next. */
	const next = $derived(soonest.find((e) => e.id === only) ?? soonest[0]);

	/** Locked, showing nothing (the strip's "hide all"). */
	const hidden = $derived(tracker.masked && tracker.locked === 'hide');

	let open = $state(/** @type {'views' | 'dates' | null} */ (null));
	/** Into the menu as it opens, so Escape and the arrows' Tab work. @param {HTMLElement} node */
	const focus = (node) => node.focus();
	/** @param {() => void} action */
	function choose(action) {
		open = null;
		action();
	}
	/** @param {string | null} id */
	function narrow(id) {
		only = id;
		at = 0;
		asked = null;
		board?.scrollTo({ left: 0 });
	}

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

	/** How many are bought, or wrapped once they're all bought. @param {Gift[]} plans */
	function progress(plans) {
		const bought = plans.filter((g) => stageOf(g) !== 'planned').length;
		const wrapped = plans.filter((g) => ['wrapped', 'given'].includes(stageOf(g))).length;
		const [done, word] = bought < plans.length ? [bought, 'bought'] : [wrapped, 'wrapped'];
		return plans.length
			? { short: `${done}/${plans.length}`, long: `${done} of ${plans.length} ${word}` }
			: { short: '', long: 'Nothing yet' };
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

	/**
	 * Round 5: zoom into one person. It's a history entry (shallow
	 * routing), so the browser's Back, and a phone's back swipe, return to
	 * the grid; the grid's scroll comes back with it.
	 *
	 * @typedef {{ person: string, gift?: string | null, add?: boolean }} Zoom
	 */
	const zoom = $derived(/** @type {Zoom | undefined} */ (/** @type {any} */ (page.state).zoom) ?? null);
	let gridY = 0;
	/** @param {string} person @param {{ gift?: string, add?: boolean }} [more] */
	function zoomTo(person, more = {}) {
		gridY = window.scrollY;
		pushState('', { zoom: { person, ...more } });
		window.scrollTo(0, 0);
	}
	let wasZoomed = false;
	$effect(() => {
		if (zoom) wasZoomed = true;
		else if (wasZoomed) {
			wasZoomed = false;
			tick().then(() => window.scrollTo(0, gridY));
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
	// Hiding the gifts closes an open one for good, not until they're back.
	$effect(() => {
		if (tracker.masked) editing = null;
	});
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

{#snippet tag(/** @type {string} */ text, /** @type {string} */ place = '')}
	{#if tracker.showHelp}
		<span
			class={[
				'pointer-events-none rounded-full bg-sun px-2 py-0.5 text-[11.5px] leading-tight font-bold whitespace-nowrap text-ink',
				place
			]}>{text}</span
		>
	{/if}
{/snippet}

<!-- The next date, in a line. Tap for the others, or just one Exchange's gifts. -->
{#snippet countdown()}
	<div class="relative flex min-w-0 items-center gap-2">
		<button
			type="button"
			class={[
				'flex h-8 items-center gap-1 rounded-full text-[14px] font-bold whitespace-nowrap',
				only ? 'bg-ink px-3 text-sun' : 'px-1'
			]}
			aria-haspopup="menu"
			aria-expanded={open === 'dates'}
			onclick={() => (open = open === 'dates' ? null : 'dates')}
		>
			{SHORT[next.id]} · {daysTo(next.date)} days
			<IconChevronDown size={15} stroke={2.5} aria-hidden="true" />
		</button>
		{@render tag('All dates')}
		{#if open === 'dates'}
			<Menu onclose={() => (open = null)} class="top-9 left-0 min-w-60">
				{#each soonest as e, i (e.id)}
					<button
						type="button"
						role="menuitemradio"
						aria-checked={only === e.id}
						class="flex w-full items-center gap-2.5 px-3 py-2 text-left font-bold"
						{@attach (node) => void (i === 0 && focus(node))}
						onclick={() => choose(() => narrow(only === e.id ? null : e.id))}
					>
						<span style:zoom="0.62"><DateSticker date={e.date} decorative /></span>
						<span class="flex-1">{SHORT[e.id]} · {daysTo(e.date)} days</span>
						{#if only === e.id}<IconCheck size={18} stroke={3} aria-hidden="true" />{/if}
					</button>
				{/each}
				{#if only}
					<button type="button" role="menuitem" class="block w-full px-4 py-3 text-left font-semibold text-soft" onclick={() => choose(() => narrow(null))}>Show every exchange</button>
				{/if}
			</Menu>
		{/if}
	</div>
{/snippet}

<!-- One row, here on every view: the next date, then the views icon. A
     person's page has its own date and back button instead (round 6). -->
{#if !zoom}
<div class="sticky top-[var(--proto-top)] z-[15] flex h-12 items-center gap-2 bg-paper px-3">
	<div class="min-w-0 flex-1">
		{#if by === 'person' && !hidden}
			<div
				bind:this={chips}
				class="relative flex gap-1.5 overflow-x-auto pr-4"
				style:scrollbar-width="none"
				style:mask-image="linear-gradient(to left, transparent, black 18px)"
			>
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
			</div>
		{:else}
			{@render countdown()}
		{/if}
	</div>
	<div class="relative flex-none">
		<button
			type="button"
			class="grid size-10 place-items-center rounded-full edge-thin bg-card"
			aria-label="Views and order"
			aria-haspopup="menu"
			aria-expanded={open === 'views'}
			onclick={() => (open = open === 'views' ? null : 'views')}
			><IconAdjustments size={20} stroke={2.25} aria-hidden="true" /></button
		>
		{@render tag('Views', 'absolute right-11 top-2.5')}
		{#if open === 'views'}
			<Menu onclose={() => (open = null)} class="top-11 right-0 min-w-48">
				{#each VIEWS as [key, label] (key)}
					<button
						type="button"
						role="menuitemradio"
						aria-checked={by === key}
						class={['flex w-full items-center justify-between px-4 py-3 text-left', by === key ? 'bg-sun font-extrabold' : 'font-semibold']}
						{@attach (node) => void (by === key && focus(node))}
						onclick={() =>
							choose(() => {
								if (zoom) history.back();
								by = key;
							})}
						>{label}{#if by === key}<IconCheck size={18} stroke={3} aria-hidden="true" />{/if}</button
					>
				{/each}
				<button type="button" role="menuitem" class="block w-full px-4 py-3 text-left font-semibold" onclick={() => choose(() => (ordering = true))}>Reorder</button>
				<button type="button" role="menuitem" class="block w-full px-4 py-3 text-left font-semibold" onclick={() => choose(() => (adding = true))}>Add a person</button>
				{#if tracker.bar === 'side'}
					<!-- Round 7: off the bottom bar, so plain on/off here. -->
					<div class="mx-4 border-t border-hair" role="separator"></div>
					<button type="button" role="menuitemcheckbox" aria-checked={tracker.prices} disabled={tracker.masked} class="flex w-full items-center justify-between px-4 py-3 text-left font-semibold disabled:text-soft" onclick={() => choose(() => (tracker.prices = !tracker.prices))}>Prices{#if tracker.prices}<IconCheck size={18} stroke={3} aria-hidden="true" />{/if}</button>
					<button type="button" role="menuitemcheckbox" aria-checked={tracker.help} class="flex w-full items-center justify-between px-4 py-3 text-left font-semibold" onclick={() => choose(() => (tracker.help = !tracker.help))}>Help{#if tracker.help}<IconCheck size={18} stroke={3} aria-hidden="true" />{/if}</button>
				{/if}
			</Menu>
		{/if}
	</div>
</div>
{/if}

{#if by === 'person' && !hidden && !zoom}<div class="relative z-[14] px-3 pb-1.5">{@render countdown()}</div>{/if}

<!-- A person's page shows even while gifts are hidden (masked), so the
     splash can land there locked and teach the Gifts button. -->
{#if zoom}
	{#key `${zoom.person}:${zoom.gift}`}
		<PersonPage person={zoom.person} gift={zoom.gift} add={zoom.add} onback={() => history.back()} />
	{/key}
{:else if hidden}
	<LockedGift />
{:else if by === 'stage'}
	<!-- B's own sticky strip stops under the row above. -->
	<div class="relative" style:--proto-top="86px">
		<VariantB exchange={only} ideas />
	</div>
{:else if by === 'everyone'}
	<!-- The sheet of paper: three across (round 6; four left too many
	     widowed words), names on top, plain lists under them. -->
	<div class="mx-3 grid grid-cols-3 gap-y-4 rounded-card border-[1.5px] border-line bg-card px-1 py-3">
		{#each columns as { p, plans, rows }, i (p.key)}
			<section class={['flex min-w-0 flex-col px-2', i % 3 && 'border-l border-hair']} aria-label={tracker.whoIs(p)}>
				<h2>
					<button
						type="button"
						class="block w-full rounded-lg px-1.5 py-1 text-left text-[13.5px] leading-tight font-extrabold break-words"
						style:background={colourOf(p)}
						onclick={() => zoomTo(p.key)}>{tracker.whoIs(p)}</button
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
									'flex w-full items-start gap-1.5 py-1 text-left text-[13.5px] leading-tight font-medium',
									(g.kind === 'maybe' || g.done.given) && 'text-soft'
								]}
								aria-label="{nameOf(g)}, {g.kind === 'maybe' ? 'idea' : STAGE_LABEL[stageOf(g)]}"
								onclick={() => zoomTo(p.key, { gift: g.id })}
							>
								<span class="mt-0.5"><StageMark stage={stageOf(g)} idea={g.kind === 'maybe'} size={13} /></span>
								<span class="min-w-0">
									<span class="line-clamp-2 break-words text-pretty" lang="en">{nameOf(g)}</span>
									{#if tracker.price(g)}<span class="text-[11px] text-soft">{tracker.price(g)}</span>{/if}
								</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if !tracker.masked}
					<button type="button" class="mt-auto grid h-8 w-full place-items-center text-soft" aria-label="Add a gift for {p.name}" onclick={() => zoomTo(p.key, { add: true })}>{#if tracker.showHelp}{@render tag('Add')}{:else}<IconPlus size={15} stroke={2.5} />{/if}</button>
				{/if}
			</section>
		{/each}
	</div>
{:else}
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
		{#each columns as { p, plans, rows }, i (p.key)}
			{@const done = progress(plans)}
			<section class="w-[calc(50%-1.1rem)] flex-none snap-start overflow-hidden rounded-card border-[1.5px] border-line bg-card" aria-label={tracker.whoIs(p)}>
				<header class="px-3 py-1.5 leading-tight" style:background={colourOf(p)}>
					<div class="flex items-baseline gap-2">
						<h2 class="min-w-0 flex-1 truncate text-[16px] font-extrabold">{tracker.whoIs(p)}</h2>
						<span class="flex-none text-[13px] font-semibold"
							><span aria-hidden="true">{tracker.total(plans) || done.short}</span><span class="sr-only">{done.long}</span></span
						>
					</div>
					<!-- What "2/3" means, and which Exchange they're from. -->
					{#if tracker.showHelp}
						<p class="truncate text-[11.5px] font-medium">{[done.long, ...p.exchanges.map((e) => SHORT[e])].join(' · ')}</p>
					{/if}
				</header>
				<ul class="[&>li]:border-b [&>li]:border-hair">
					{#each rows as g, row (g.id)}
						<li class="relative flex items-center">
							{#if i === 0 && row === 0}{@render tag('← Tap: next stage', 'absolute left-9 top-6 z-[1]')}{/if}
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
							placeholder={tracker.showHelp ? 'Hat? = idea' : 'Add…'}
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
{/if}

<!-- Help's key floats over the list, so turning it on moves nothing. -->
{#if tracker.showHelp}
	<div
		class="pointer-events-none fixed inset-x-3 bottom-[var(--proto-bottom)] z-[11] mx-auto max-w-[calc(28rem-1.5rem)] rounded-card bg-sun px-3.5 py-2 text-[12.5px] font-bold"
	>
		{#if !hidden && (zoom || by !== 'stage')}
			<p class="mb-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
				{#each STAGES as s (s)}
					<span class="flex items-center gap-1"><StageMark stage={s} size={13} /> {STAGE_LABEL[s]}</span>
				{/each}
				<span class="flex items-center gap-1"><StageMark stage="planned" idea size={13} /> Idea</span>
			</p>
			<p class="font-semibold">
				{by === 'everyone' && !zoom ? 'Tap a name or a gift to open it.' : 'Tap a gift for more.'}
			</p>
		{:else if !hidden}
			<p class="font-semibold">Swipe for each stage. → moves a gift on.</p>
		{/if}
		<p class="font-semibold">
			{claimsLock.state.mode === 'on' ? 'Gifts: tap to hide.' : tracker.bar === 'side' && tracker.keep === 'swipe' ? 'Gifts: hold to peek, slide up to keep on.' : 'Gifts: press to peek, twice to keep on.'}
		</p>
	</div>
{/if}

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
