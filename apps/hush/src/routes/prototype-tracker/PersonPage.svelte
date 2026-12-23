<script>
	// PROTOTYPE (GH #226), round 5: one person, zoomed in from E's grid.
	// Their own list from the Exchange (what they asked for, and which of it
	// you've claimed), then your gifts for them with stages, notes and the
	// "?" ideas, each opening in place. Back is the browser's: the grid comes
	// back where you left it.
	import { tick } from 'svelte';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconLock from '@tabler/icons-svelte/icons/lock';
	import Button from '$lib/components/ui/Button.svelte';
	import StageMark from './StageMark.svelte';
	import {
		tracker,
		stageOf,
		daysTo,
		exchangeOf,
		money,
		planVerb,
		STAGES,
		STAGE_LABEL,
		SHORT,
		WISHLISTS
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */

	/**
	 * @type {{ person: string, gift?: string | null, add?: boolean, onback: () => void }}
	 */
	let { person, gift = null, add = false, onback } = $props();

	const p = $derived(/** @type {import('./tracker.svelte.js').Person} */ (tracker.people.find((x) => x.key === person)));
	const mine = $derived(tracker.gifts.filter((g) => g.person === person));
	const rows = $derived([...mine.filter((g) => g.kind !== 'maybe'), ...mine.filter((g) => g.kind === 'maybe')]);
	const list = $derived(WISHLISTS[person] ?? []);
	/** Their next date, from the soonest of their Exchanges. */
	const when = $derived(
		p.exchanges
			.map((e) => exchangeOf(e))
			.filter((e) => daysTo(e.date) >= 0)
			.sort((a, b) => (a.date < b.date ? -1 : 1))[0]
	);

	// svelte-ignore state_referenced_locally
	let open = $state(gift);
	let openItem = $state(/** @type {string | null} */ (null));
	let draft = $state('');

	/** The gift you came for: scrolled to, lit and opened. @param {HTMLElement} node @param {string} id */
	function arrive(node, id) {
		if (id !== gift) return;
		tick().then(() => node.scrollIntoView({ block: 'center' }));
	}
	/** @param {HTMLElement} node */
	const focusIf = (node) => void (add && tick().then(() => node.focus({ preventScroll: false })));

	/** @param {Gift} g */
	const nameOf = (g) => (g.kind === 'maybe' ? `${tracker.label(g)}?` : tracker.label(g));
	/** @param {string} itemId */
	const mark = (itemId) => {
		const g = mine.find((x) => x.itemId === itemId);
		return g ? (g.kind === 'maybe' ? 'maybe' : 'mine') : null;
	};

	/** @param {SubmitEvent} event */
	function addOne(event) {
		event.preventDefault();
		const typed = draft.trim();
		const name = typed.replace(/\s*\?+$/, '');
		if (!name) return;
		tracker.addOffList({ person, exchange: p.exchanges[0] ?? 'none', name, idea: name !== typed });
		draft = '';
	}
</script>

<div class="px-3 pt-3 pb-4">
	<header
		class="flex items-center gap-2.5 rounded-block edge-chunky px-3 py-3 shadow-pop"
		style:background={p.colour}
	>
		<button
			type="button"
			class="grid size-10 flex-none place-items-center rounded-full edge-bold bg-card"
			aria-label="Back to everyone"
			onclick={onback}><IconChevronLeft size={22} stroke={2.5} aria-hidden="true" /></button
		>
		<div class="min-w-0 flex-1 leading-tight">
			<h2 class="truncate text-[24px] font-extrabold">{tracker.whoIs(p)}</h2>
			{#if when}
				<p class="text-[13.5px] font-semibold">{SHORT[when.id]} · {daysTo(when.date)} days</p>
			{/if}
		</div>
		{#if tracker.total(mine)}<span class="text-[15px] font-extrabold">{tracker.total(mine)}</span>{/if}
	</header>

	<h3 class="mx-1 mt-5 mb-1.5 text-[15px] font-extrabold">Your gifts</h3>
	<ul class="rounded-card border-[1.5px] border-line bg-card [&>li+li]:border-t [&>li+li]:border-hair">
		{#each rows as g (g.id)}
			{@const expanded = open === g.id && !tracker.masked}
			<li
				{@attach (node) => arrive(node, g.id)}
				class={['scroll-my-40 transition-colors', g.id === gift && 'bg-sun-wash']}
			>
				<button
					type="button"
					class="flex min-h-12 w-full items-center gap-3 px-3.5 text-left"
					aria-expanded={expanded}
					disabled={tracker.masked}
					onclick={() => (open = open === g.id ? null : g.id)}
				>
					<StageMark stage={stageOf(g)} idea={g.kind === 'maybe'} size={22} />
					<span class={['min-w-0 flex-1 py-2.5 text-[16px] font-semibold', (g.kind === 'maybe' || g.done.given) && 'text-soft']}
						>{nameOf(g)}{#if g.copy && !tracker.masked}<span class="text-[13px] text-soft"> · {g.copy}</span>{/if}</span
					>
					{#if tracker.price(g)}<span class="text-[13px] font-semibold text-soft">{tracker.price(g)}</span>{/if}
				</button>
				{#if expanded}
					<div class="flex flex-col gap-2.5 px-3.5 pb-3.5">
						{#if g.kind === 'maybe'}
							<Button onclick={() => tracker.claimMaybe(g)}>{planVerb(g)}</Button>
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
							aria-label="Note for {g.name}, only you see it"
							placeholder="A note, just for you"
							value={g.note}
							onchange={(e) => tracker.setNote(g, e.currentTarget.value)}
						></textarea>
						{#if g.link}
							<a href={g.link} target="_blank" rel="noreferrer" class="flex items-center gap-1.5 text-[15px] font-bold underline"
								><IconExternalLink size={17} stroke={2.25} aria-hidden="true" /> Link from their list</a
							>
						{/if}
					</div>
				{/if}
			</li>
		{/each}
		{#if !tracker.masked}
			<li>
				<form onsubmit={addOne}>
					<input
						{@attach focusIf}
						class="h-12 w-full scroll-mb-44 bg-transparent px-3.5 text-base font-medium placeholder:text-soft/70 focus-visible:outline-offset-[-3px]"
						placeholder={tracker.showHelp ? 'Add… (end with ? for an idea)' : 'Add…'}
						aria-label="Add a gift for {p.name}; end with ? for an idea"
						autocomplete="off"
						enterkeyhint="enter"
						bind:value={draft}
					/>
				</form>
			</li>
		{/if}
	</ul>

	<!-- Their own list: what they asked for. Hidden with the lock, since
	     whose list you're reading can be the secret. -->
	{#if tracker.masked}
		<p class="mx-1 mt-6 flex items-center gap-2 text-[15px] font-semibold text-soft">
			<IconLock size={18} stroke={2.25} aria-hidden="true" /> Their list is hidden while gifts are.
		</p>
	{:else}
		<h3 class="mx-1 mt-6 mb-1.5 text-[15px] font-extrabold">
			{p.exchanges.length ? `${p.name}’s list` : 'No list in Hush'}
		</h3>
		{#if list.length}
			<ul class="rounded-card border-[1.5px] border-line bg-card [&>li+li]:border-t [&>li+li]:border-hair">
				{#each list as item (item.id)}
					{@const m = mark(item.id)}
					<li>
						<button
							type="button"
							class="flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left"
							aria-expanded={openItem === item.id}
							onclick={() => (openItem = openItem === item.id ? null : item.id)}
						>
							<span class={['min-w-0 flex-1 text-[16px] font-semibold', item.taken && !m && 'text-soft line-through']}>{item.name}</span>
							{#if m === 'mine'}
								<span class="rounded-full bg-ink px-2.5 py-0.5 text-[12px] font-extrabold text-sun">✓ You</span>
							{:else if m === 'maybe'}
								<span class="rounded-full border-[1.5px] border-dashed border-ink px-2 py-0.5 text-[12px] font-extrabold">Maybe</span>
							{:else if item.taken}
								<span class="text-[12.5px] font-bold text-soft">Taken</span>
							{:else if tracker.showPrices && item.price !== null}
								<span class="text-[13px] font-semibold text-soft">~{money(item.price)}</span>
							{/if}
						</button>
						{#if openItem === item.id}
							<div class="flex flex-wrap items-center gap-2 px-3.5 pb-3">
								{#if item.note}<p class="w-full text-[14px] text-soft italic">“{item.note}”</p>{/if}
								{#if item.link}
									<a href={item.link} target="_blank" rel="noreferrer" class="flex items-center gap-1 text-[14px] font-bold underline"
										><IconExternalLink size={16} stroke={2.25} aria-hidden="true" /> Link</a
									>
								{/if}
								{#if !m && !item.taken}
									<Button size="sm" onclick={() => ((open = tracker.fromList(person, item, false).id), (openItem = null))}>Claim</Button>
									<Button variant="outline" size="sm" onclick={() => ((openItem = null), tracker.fromList(person, item, true))}>Maybe</Button>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mx-1 text-[14px] font-medium text-soft">They aren’t in an exchange, so there’s no list to look at.</p>
		{/if}
	{/if}
</div>
