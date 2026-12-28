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

  Round 4, E only, takes things off the screen: the lock, Prices and Help are
  three hold-or-tap buttons (ActionBar), the views are behind one icon, one
  line counts down, and the key is behind Help. It also mocks the name
  opening (?splash=on) and the Exchanges tab (?screen=home).
  Also for E: ?view=person|stage, ?help=on.

  Round 5, E only: a name or gift in Everyone zooms into that person (their
  list, your gifts), Gifts shows on press, the bar is icons until Help, and
  the splash has a little gift checking over its shoulder.

  Round 7 (GH #232), E only: does Gifts need a band of its own? ?bar=side
  (the default) puts it beside the tabs, no extra height, with Prices and
  Help in the views menu; ?bar=band is round 6. 
  Round 8 (GH #232), E only: Gifts stays beside the tabs. Press to peek,
  slide up a little to keep on (?keep=double, or the strip, for the double
  tap); a padlock-and-eye icon; and a locked screen that says what's hidden.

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
	import { pushState } from '$app/navigation';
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
	import ActionBar from './ActionBar.svelte';
	import HomeMock from './HomeMock.svelte';
	import Splash from './Splash.svelte';
	import { tracker } from './tracker.svelte.js';
	import PhoneQr from './PhoneQr.svelte';

	/** @type {{ data: { lan: string | null } }} */
	let { data } = $props();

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

	const isE = $derived(current === 'E');
	const side = $derived(isE && tracker.bar === 'side');
	/** E's two extra screens. */
	let home = $state(page.url.searchParams.get('screen') === 'home');
	let splash = $state(page.url.searchParams.get('splash') === 'on');
	/** @param {boolean} toHome */
	function leaveSplash(toHome) {
		splash = false;
		home = toHome;
		window.scrollTo(0, 0);
	}

	claimsLock.send({ type: 'enter', scope: 'giving' });
	onMount(() => {
		if (page.url.searchParams.get('keep') === 'double') tracker.keep = 'double';
		if (page.url.searchParams.get('bar') === 'band') tracker.bar = 'band';
		if (page.url.searchParams.get('help') === 'on') tracker.help = true;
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

<PhoneQr lan={data.lan} />

<!-- --proto-bottom: what the fixed bottom area (lock + tab bar) takes. -->
<div
	class="mx-auto min-h-svh max-w-md bg-paper"
	style:padding-bottom="calc(var(--proto-bottom) + {isE && tracker.showHelp ? '7.5rem' : '1.5rem'})"
	style:--proto-top="38px"
	style:--proto-bottom="calc({side ? 5.25 : isE ? 8.5 : 9}rem + env(safe-area-inset-bottom))"
>
	<Switcher {variants} {current} />
	<StateStrip
		variant={current}
		onsplash={isE ? () => (splash = true) : undefined}
		onhome={isE ? () => leaveSplash(true) : undefined}
	/>

	{#if isE}
		<!-- No header block: the lit tab already says where you are. -->
		{#if !home}<h1 class="sr-only">Giving</h1>{/if}
	{:else}
		<ScreenHeader title="Giving" colour="var(--color-mint)" />
	{/if}

	{#if isE}
		{#if home}<HomeMock />{:else}<VariantE />{/if}
	{:else if !claimsLock.showing && tracker.locked === 'hide'}
		<EmptyState title="Only you can see this">
			What you’re giving, for everyone in every exchange, and your Maybes. Hold the lock below to
			peek, or slide it to keep this open.
		</EmptyState>
	{:else}
		{#if current === 'A'}<VariantA />{/if}
		{#if current === 'B'}<VariantB />{/if}
		{#if current === 'C'}<VariantC />{/if}
		{#if current === 'D'}<VariantD />{/if}
	{/if}
</div>

{#if splash}
	<!-- "Start planning" goes straight to who you got, still locked (round
	     6): learning the Gifts button is part of the first time. -->
	<Splash
		onstart={() => {
			leaveSplash(false);
			if (tracker.coach === 'none') tracker.coach = 'due';
			pushState('', { zoom: { person: 'priya' } });
		}}
		onhome={() => leaveSplash(true)}
	/>
{/if}

<!--
  The thumb zone, one fixed area: the ✓ lock, then the tab bar (a copy,
  inert: the real one links into signed-in screens). The paper behind it
  fades out, so rows scroll away under it instead of showing between.
-->
<div
	class={[
		'pointer-events-none fixed inset-x-0 bottom-0 z-10 mx-auto max-w-md px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]',
		// E: a solid band, so a list's end scrolls clear of the buttons
		// instead of sitting behind them.
		// Round 7, beside the tabs: nothing behind it, like the real tab bar.
		side ? 'flex gap-2' : isE ? 'border-t border-hair bg-paper pt-2.5' : 'bg-linear-to-t from-paper from-80% to-transparent pt-1'
	]}
>
	{#if isE}
		{#if !home && !side}<ActionBar />{/if}
	{:else}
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
	{/if}
	<nav aria-label="Main (mock)" class="min-w-0 flex-1">
	<ul class="pointer-events-auto flex rounded-full bg-ink p-1.5">
		{#each tabs as { label, Icon } (label)}
			{@const look = [
				'flex w-full flex-col items-center gap-px rounded-full px-1 py-1.5 text-[11px] font-bold',
				label === (isE && home ? 'Exchanges' : 'Giving') ? 'bg-sun text-ink' : 'text-on-ink'
			]}
			<li class="flex-1">
				{#if isE && (label === 'Giving' || label === 'Exchanges')}
					<button type="button" class={look} onclick={() => leaveSplash(label === 'Exchanges')}>
						<Icon size={22} stroke={2} aria-hidden="true" />
						{label}
					</button>
				{:else}
					<span class={look}>
						<Icon size={22} stroke={2} aria-hidden="true" />
						{label}
					</span>
				{/if}
			</li>
		{/each}
	</ul>
	</nav>
	{#if side && !home}<ActionBar side />{/if}
</div>
