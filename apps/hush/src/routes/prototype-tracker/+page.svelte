<!--
  PROTOTYPE, throwaway (GH #226): "What should the gift tracker look like?"
  Five structurally different trackers on a mock Giving tab, switched by
  ?v=A|B|C|D|E, the black bar at the top, or ←/→. They share one in-memory store
  (tracker.svelte.js), so a gift you move stays moved when you flip.

  A  Stage chip per row on today's Giving tab, grouped by person.
  B  A board: Planned / Bought / Arrived / Wrapped / Given columns.
  C  A checklist per gift, with notes, and "3 of 7 wrapped".
  D  This week: the next action for each gift, soonest Exchange first.
  E  (round 2) By person, like a paper list: a plain column per giftee, one
     short line per gift, ideas marked "?", including people in no Exchange.
     Two columns at a time, everyone at once, or B's stages.

  Round 2 also moves the ✓ lock to the bottom, above the tab bar, in all of
  them (that's where thumbs are), and hides prices unless you ask for them.

  The black strip at the top is prototype chrome: the knobs for the open
  questions (Maybes as Planned? what shows under the ✓ lock?) and the live
  state. ?lock=on starts with the ✓ lock unlocked.

  Run:  npm --prefix apps/hush run prototype:tracker
  Open: http://localhost:5198/prototype-tracker?v=A
  No sign-in, no djibb, no persistence; dev builds only.
-->
<script>
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import IconUsersGroup from '@tabler/icons-svelte/icons/users-group';
	import IconGift from '@tabler/icons-svelte/icons/gift';
	import IconListCheck from '@tabler/icons-svelte/icons/list-check';
	import IconInbox from '@tabler/icons-svelte/icons/inbox';
	import ScreenHeader from '$lib/components/ui/ScreenHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ClaimsLock from '$lib/components/claims/ClaimsLock.svelte';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import Switcher from './Switcher.svelte';
	import StateStrip from './StateStrip.svelte';
	import VariantA from './VariantA.svelte';
	import VariantB from './VariantB.svelte';
	import VariantC from './VariantC.svelte';
	import VariantD from './VariantD.svelte';
	import VariantE from './VariantE.svelte';
	import { tracker } from './tracker.svelte.js';

	const variants = [
		{ key: 'A', name: 'Stage chips' },
		{ key: 'B', name: 'Board' },
		{ key: 'C', name: 'Checklists' },
		{ key: 'D', name: 'This week' },
		{ key: 'E', name: 'By person' }
	];
	const keys = variants.map((v) => v.key);
	const current = $derived.by(() => {
		const v = (page.url.searchParams.get('v') ?? 'A').toUpperCase();
		return keys.includes(v) ? v : 'A';
	});

	claimsLock.send({ type: 'enter', scope: 'giving' });
	onMount(() => {
		if (page.url.searchParams.get('lock') === 'on' && !claimsLock.showing) {
			claimsLock.send({ type: 'toggle' });
		}
		const locked = page.url.searchParams.get('locked');
		if (locked === 'stages' || locked === 'hide') tracker.locked = locked;
		if (page.url.searchParams.get('prices') === 'on') tracker.prices = true;
		if (page.url.searchParams.get('maybes') === 'separate') tracker.maybes = 'separate';
	});

	const tabs = [
		{ label: 'Exchanges', Icon: IconUsersGroup },
		{ label: 'Giving', Icon: IconGift },
		{ label: 'My List', Icon: IconListCheck },
		{ label: 'Inbox', Icon: IconInbox }
	];
</script>

<svelte:head><title>PROTOTYPE · Gift tracker ({current})</title></svelte:head>

<!-- --proto-bottom: what the fixed bottom area (lock + tab bar) takes. -->
<div
	class="mx-auto min-h-svh max-w-md bg-paper pb-[calc(var(--proto-bottom)+1.5rem)]"
	style:--proto-top="38px"
	style:--proto-bottom="calc(9rem + env(safe-area-inset-bottom))"
>
	<Switcher {variants} {current} />
	<StateStrip variant={current} />

	<ScreenHeader title="Giving" colour="var(--color-mint)" />

	{#if !claimsLock.showing && tracker.locked === 'hide'}
		<EmptyState title="Only you can see this">
			What you’re giving, for everyone in every exchange, and your Maybes. Hold the lock below to
			peek, or slide it to keep this open.
		</EmptyState>
	{:else}
		{#if current === 'A'}<VariantA />{/if}
		{#if current === 'B'}<VariantB />{/if}
		{#if current === 'C'}<VariantC />{/if}
		{#if current === 'D'}<VariantD />{/if}
		{#if current === 'E'}<VariantE />{/if}
	{/if}
</div>

<!--
  The thumb zone, one fixed area: the ✓ lock, then the tab bar (a copy,
  inert: the real one links into signed-in screens). The paper behind it
  fades out, so rows scroll away under it instead of showing between.
-->
<div
	class="pointer-events-none fixed inset-x-0 bottom-0 z-10 mx-auto max-w-md bg-linear-to-t from-paper from-80% to-transparent px-3 pt-1 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
>
	<div class="pointer-events-auto mb-2 flex items-end gap-2">
		<!-- The shorter track needs the label's empty right side back. -->
		<div class="-mx-4 min-w-0 flex-1 [&_[data-claims-lock]>span]:right-2.5 [&_[data-claims-lock]>span]:text-[13px]">
			<ClaimsLock noun="gifts" toggleLabel="Show your gifts" />
		</div>
		<!-- Dimmed while the lock hides the gifts: prices never show over it. -->
		<button
			type="button"
			aria-pressed={tracker.prices}
			disabled={!claimsLock.showing}
			class={[
				'relative z-1 h-12 flex-none rounded-full edge-bold px-3 text-[13px] font-extrabold disabled:text-soft',
				tracker.showPrices ? 'bg-sun' : 'bg-card'
			]}
			onclick={() => (tracker.prices = !tracker.prices)}>Prices</button
		>
	</div>
	<nav aria-label="Main (mock)">
	<ul class="pointer-events-auto flex rounded-full bg-ink p-1.5">
		{#each tabs as { label, Icon } (label)}
			<li class="flex-1">
				<span
					class={[
						'flex flex-col items-center gap-px rounded-full px-1 py-1.5 text-[11px] font-bold',
						label === 'Giving' ? 'bg-sun text-ink' : 'text-on-ink'
					]}
				>
					<Icon size={22} stroke={2} aria-hidden="true" />
					{label}
				</span>
			</li>
		{/each}
	</ul>
	</nav>
</div>
