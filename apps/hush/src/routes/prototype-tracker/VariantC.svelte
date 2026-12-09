<script>
	// PROTOTYPE (GH #226), variant C: a checklist per gift. Each gift opens
	// to ☐ bought ☐ arrived ☐ wrapped ☐ given, what it actually cost and a
	// note. Steps are independent ticks, not one stage: an in-person buy can
	// skip "arrived". Progress is counted, per person and overall.
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';
	import Avatar from '$lib/components/ui/Avatar.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import SectionTitle from '$lib/components/ui/SectionTitle.svelte';
	import {
		tracker,
		byPerson,
		totals,
		money,
		exchangeOf,
		personName,
		STAGE_COLOUR,
		SHORT
	} from './tracker.svelte.js';

	/** @typedef {import('./tracker.svelte.js').Gift} Gift */

	const STEPS = /** @type {const} */ (['bought', 'arrived', 'wrapped', 'given']);
	const BAR = /** @type {const} */ (['given', 'wrapped', 'arrived', 'bought']);
	const STEP_LABEL ={ bought: 'Bought', arrived: 'Arrived', wrapped: 'Wrapped', given: 'Given' };

	const people = $derived(byPerson(tracker.tracked));
	const all = $derived(totals(tracker.tracked));
	/** Wrapped counts given too: it's past wrapping. @param {Gift[]} gs */
	const wrapped = (gs) => gs.filter((g) => g.done.wrapped || g.done.given).length;

	let open = $state(/** @type {string | null} */ (null));
	/** @type {Record<string, string>} */
	let drafts = $state({});

	/** @param {string} person */
	function addInline(person) {
		const name = (drafts[person] ?? '').trim();
		if (!name) return;
		const ex = tracker.gifts.find((g) => g.person === person)?.exchange ?? 'xmas';
		tracker.addOffList({ person, exchange: ex, name });
		drafts[person] = '';
	}

	/** @param {Gift} g */
	function diff(g) {
		if (g.spent === null || g.est === null || g.spent === g.est) return '';
		return g.spent > g.est ? `${money(g.spent - g.est)} over` : `${money(g.est - g.spent)} under`;
	}
</script>

<!-- Overall: the number the spreadsheet's bottom row used to give. -->
<div class="mx-3 mt-3 rounded-card edge-bold bg-card p-4 shadow-pop-sm">
	<p class="text-[28px] leading-none font-extrabold">
		{wrapped(tracker.tracked)} <span class="text-lg text-soft">of {all.count} wrapped</span>
	</p>
	<div class="mt-2.5 flex h-3 overflow-hidden rounded-full edge-thin" aria-hidden="true">
		{#each BAR as s (s)}
			<span style:width="{(all.by[s] / all.count) * 100}%" style:background={STAGE_COLOUR[s]}></span>
		{/each}
	</div>
	<p class="mt-2 text-[13px] font-semibold text-soft">
		{all.by.planned} to buy · {all.by.bought} on the way · {all.by.arrived} to wrap · {all.by.given} given
	</p>
	{#if !tracker.masked}
		<div class="mt-3 grid grid-cols-3 gap-2 text-center">
			<div class="rounded-2xl bg-paper py-1.5"><p class="text-lg font-extrabold">{money(all.spent)}</p><p class="text-[11.5px] font-bold text-soft">spent</p></div>
			<div class="rounded-2xl bg-paper py-1.5"><p class="text-lg font-extrabold">~{money(all.left)}</p><p class="text-[11.5px] font-bold text-soft">still to buy</p></div>
			<div class="rounded-2xl bg-paper py-1.5"><p class="text-lg font-extrabold">~{money(all.spent + all.left)}</p><p class="text-[11.5px] font-bold text-soft">all in</p></div>
		</div>
	{/if}
</div>

{#each people as p (p.key)}
	{@const ss = exchangeOf(p.gifts[0].exchange).kind === 'assigned'}
	{@const w = wrapped(p.gifts)}
	<section aria-label="For {tracker.who(p.gifts[0])}">
		<div class="mx-4 mt-5 mb-2 flex items-center gap-2.5">
			<Avatar name={ss && tracker.masked ? '?' : p.name} />
			<div class="min-w-0 flex-1">
				<h2 class="truncate text-[17px] font-extrabold">{tracker.who(p.gifts[0])}</h2>
				<div class="mt-1 flex items-center gap-2">
					<span class="h-1.5 flex-1 overflow-hidden rounded-full bg-hair">
						<span class="block h-full rounded-full bg-ink" style:width="{(w / p.gifts.length) * 100}%"></span>
					</span>
					<span class="text-[12.5px] font-bold text-soft">{w} of {p.gifts.length} wrapped</span>
				</div>
			</div>
		</div>
		<ListCard label="Giving to {p.name}">
			{#each p.gifts as g (g.id)}
				<li>
					<button
						type="button"
						class="flex w-full items-center gap-2.5 py-2.5 pr-3 pl-4 text-left"
						aria-expanded={open === g.id}
						disabled={tracker.masked}
						onclick={() => (open = open === g.id ? null : g.id)}
					>
						<span class="min-w-0 flex-1">
							<span class={['line-clamp-2 text-base font-semibold', g.done.given && 'text-soft line-through']}>{tracker.label(g)}</span>
							<span class="block truncate text-[13px] font-medium text-soft">
								{[
									!tracker.masked && g.kind === 'maybe' && 'Maybe',
									!tracker.masked && g.kind === 'offlist' && 'Not on their list',
									!tracker.masked && g.copy,
									SHORT[g.exchange],
									!tracker.masked && (g.spent !== null ? `${money(g.spent)}` : g.est !== null ? `~${money(g.est)}` : '')
								]
									.filter(Boolean)
									.join(' · ')}
							</span>
						</span>
						<!-- B A W G: one pip per step. -->
						<span class="flex flex-none gap-1" aria-label="{STEPS.filter((s) => g.done[s]).length} of 4 steps">
							{#each STEPS as s (s)}
								<span
									class="grid size-5 place-items-center rounded-md border-[1.5px] border-ink text-[10px] font-extrabold"
									style:background={g.done[s] ? STAGE_COLOUR[s] : 'var(--color-card)'}
									>{s[0].toUpperCase()}</span
								>
							{/each}
						</span>
						{#if !tracker.masked}
							<IconChevronDown size={16} stroke={2.5} class={open === g.id ? 'rotate-180' : ''} />
						{/if}
					</button>
					{#if open === g.id && !tracker.masked}
						<div class="flex flex-col gap-2.5 px-4 pb-3.5">
							<div class="grid grid-cols-2 gap-1.5">
								{#each STEPS as s (s)}
									<label
										class="flex items-center gap-2 rounded-xl edge-thin px-3 py-2 text-[15px] font-bold"
										style:background={g.done[s] ? STAGE_COLOUR[s] : 'var(--color-card)'}
									>
										<input type="checkbox" class="size-5 accent-ink" checked={g.done[s]} onchange={() => tracker.toggle(g, s)} />
										{STEP_LABEL[s]}
									</label>
								{/each}
							</div>
							<div class="flex items-end gap-2">
								<label class="flex flex-1 flex-col gap-1 text-sm font-bold"
									>Spent
									<input
										class="field w-full"
										inputmode="decimal"
										placeholder={g.est !== null ? `list says ${money(g.est)}` : '$'}
										value={g.spent ?? ''}
										onchange={(e) => tracker.setSpent(g, e.currentTarget.value)}
									/></label
								>
								<p class="flex-1 pb-2.5 text-[13px] font-semibold text-soft">
									{g.est !== null ? `Estimate ${money(g.est)}` : 'No estimate'}{diff(g) ? ` · ${diff(g)}` : ''}
								</p>
							</div>
							<label class="flex flex-col gap-1 text-sm font-bold"
								>Note
								<textarea class="field" rows="2" placeholder="Where from, tracking, sizes…" value={g.note} onchange={(e) => tracker.setNote(g, e.currentTarget.value)}></textarea></label
							>
							{#if g.kind === 'maybe'}
								<Button variant="outline" size="sm" onclick={() => tracker.claimMaybe(g)}>Claim it on their list</Button>
							{/if}
						</div>
					{/if}
				</li>
			{/each}
			{#if !tracker.masked}
				<li class="flex items-center gap-2 py-1.5 pr-2 pl-4">
					<span class="text-lg font-extrabold text-soft" aria-hidden="true">+</span>
					<input
						class="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] font-semibold placeholder:text-soft"
						placeholder="something not on {p.name}’s list"
						bind:value={drafts[p.key]}
						onkeydown={(e) => e.key === 'Enter' && addInline(p.key)}
					/>
					{#if drafts[p.key]}
						<Button variant="outline" size="sm" onclick={() => addInline(p.key)}>Add</Button>
					{/if}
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
					<span class="block font-semibold">{tracker.label(m)}</span>
					<span class="block text-[13px] font-medium text-soft">for {personName(m.person)} · not counted yet</span>
				</span>
				{#if !tracker.masked}<Button variant="outline" size="sm" onclick={() => tracker.claimMaybe(m)}>Claim</Button>{/if}
			</li>
		{/each}
	</ListCard>
{/if}
