<script>
	// PROTOTYPE (GH #226): E's row of three above the tab bar: Gifts (the ✓
	// lock), Prices, Help, as icons (Help adds their words). Press Gifts to
	// peek and twice to keep them on; hold Prices or Help to preview. It stands in for
	// ClaimsLock here, so it carries the same keys, auto-off and idle rules.
	import { onDestroy } from 'svelte';
	import IconCurrencyDollar from '@tabler/icons-svelte/icons/currency-dollar';
	import IconHelp from '@tabler/icons-svelte/icons/help-circle';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { HINT_MS, IDLE_MS, isField, keyEvent } from '$lib/claims/lock.js';
	import HoldButton from './HoldButton.svelte';
	import LockEye from './LockEye.svelte';
	import PinButton from './PinButton.svelte';
	import { tracker } from './tracker.svelte.js';

	/** Round 7: only Gifts, beside the tabs. @type {{ side?: boolean }} */
	let { side = false } = $props();

	const lock = $derived(claimsLock.state);
	/** Prices was pressed with nothing showing to price. */
	let needsGifts = $state(false);
	// Round 5: a single tap on Gifts is just a flash now, so it has no hint.
	const hint = $derived(needsGifts ? 'Show gifts first' : '');

	$effect(() => {
		if (!hint) return;
		const timer = setTimeout(() => {
			claimsLock.send({ type: 'unhint' });
			needsGifts = false;
		}, HINT_MS);
		return () => clearTimeout(timer);
	});
	$effect(() => {
		if (!claimsLock.showing) return;
		needsGifts = false;
		// The first peek (or keep) is the lesson learned: the teach goes for good.
		if (tracker.coach === 'due') tracker.coach = 'done';
	});

	function release() {
		claimsLock.send({ type: 'release' });
	}
	onDestroy(() => {
		release();
		tracker.pricesPeek = false;
		tracker.helpPeek = false;
	});

	/** @param {KeyboardEvent} event */
	function key(event) {
		const target = /** @type {HTMLElement | null} */ (event.target);
		const e = keyEvent({
			type: /** @type {'keydown' | 'keyup'} */ (event.type),
			key: event.key,
			shiftKey: event.shiftKey,
			repeat: event.repeat,
			modifier: event.ctrlKey || event.metaKey || event.altKey,
			inField: isField(target) || Boolean(target?.closest?.('input, textarea, select'))
		});
		if (e) claimsLock.send(e);
	}

	// A few minutes idle hides them again.
	$effect(() => {
		if (lock.mode === 'off') return;
		/** @type {ReturnType<typeof setTimeout>} */
		let timer;
		const arm = () => {
			clearTimeout(timer);
			timer = setTimeout(() => claimsLock.send({ type: 'auto-off' }), IDLE_MS);
		};
		const events = /** @type {const} */ (['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']);
		for (const name of events) window.addEventListener(name, arm, { passive: true, capture: true });
		arm();
		return () => {
			clearTimeout(timer);
			for (const name of events) window.removeEventListener(name, arm, { capture: true });
		};
	});
</script>

<svelte:window onkeydown={key} onkeyup={key} onblur={release} />
<svelte:document onvisibilitychange={() => document.hidden && claimsLock.send({ type: 'auto-off' })} />

<!-- Icons only; Help puts the words back. -->
<div class={['pointer-events-auto relative flex', side ? 'flex-none' : 'mb-2 justify-center gap-3']}>
	{#if hint}
		<p
			class="pointer-events-none absolute bottom-full left-0 z-30 mb-2 rounded-full bg-ink px-3.5 py-1.5 text-[13px] font-bold text-sun"
		>
			{hint}
		</p>
	{/if}

	<!-- For a screen reader or the keyboard: a double tap or a hold can't be
	     done there, so Gifts is a plain switch. It shows when it has focus. -->
	<button
		type="button"
		role="switch"
		aria-checked={lock.mode !== 'off'}
		class="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:right-0 focus-visible:whitespace-nowrap focus-visible:bottom-full focus-visible:mb-2 focus-visible:rounded-full focus-visible:edge-bold focus-visible:bg-card focus-visible:px-4 focus-visible:py-2 focus-visible:text-sm focus-visible:font-bold"
		onclick={() => claimsLock.send({ type: 'toggle' })}>Show your gifts</button
	>
	<div class={['relative flex', !side && tracker.showHelp && 'flex-1']}>
		{#if tracker.coach === 'due'}
			<!-- Round 6: the first-time teach, pointing at the button. -->
			<span class="coach-ring pointer-events-none absolute inset-0 rounded-full" aria-hidden="true"></span>
			<p
				class={[
					'pointer-events-none absolute bottom-full z-30 mb-3 rounded-2xl edge-bold bg-sun px-3.5 py-2 text-[14px] leading-tight font-extrabold whitespace-nowrap shadow-pop-sm',
					side ? 'right-0' : '-left-1'
				]}
				role="status"
			>
				Hold to peek · {side && tracker.keep === 'swipe' ? 'slide up' : 'double-tap'} to keep on
				<span class={['absolute -bottom-[7px]', side ? 'right-6' : 'left-7', 'size-3 rotate-45 border-r-2 border-b-2 border-ink bg-sun']} aria-hidden="true"></span>
			</p>
		{/if}
		{#if side && tracker.keep === 'swipe'}
			<PinButton
				mode={lock.mode}
				onhold={() => claimsLock.send({ type: 'hold' })}
				onrelease={release}
				ontap={() => claimsLock.send({ type: 'tap' })}
				onpin={() => claimsLock.send({ type: 'slide' })}
			/>
		{:else}
		<HoldButton
			label="Gifts"
			Icon={LockEye}
			mode={lock.mode}
			words={tracker.showHelp}
			instant
			tab={side}
			aria-hidden="true"
			tabindex={-1}
			data-action="gifts"
			onhold={() => claimsLock.send({ type: 'hold' })}
			onrelease={release}
			ontap={() => claimsLock.send({ type: 'tap' })}
			onkeep={() => claimsLock.send({ type: 'slide' })}
		/>
		{/if}
	</div>
	{#if !side}
	<HoldButton
		label="Prices"
		Icon={IconCurrencyDollar}
		mode={tracker.masked ? 'off' : tracker.prices ? 'on' : tracker.pricesPeek ? 'peek' : 'off'}
		dim={tracker.masked}
		words={tracker.showHelp}
		aria-pressed={tracker.showPrices}
		aria-disabled={tracker.masked}
		data-action="prices"
		onhold={() => (tracker.masked ? (needsGifts = true) : (tracker.pricesPeek = true))}
		onrelease={() => (tracker.pricesPeek = false)}
		ontap={() => (tracker.masked ? (needsGifts = true) : (tracker.prices = !tracker.prices))}
	/>
	<HoldButton
		label="Help"
		Icon={IconHelp}
		mode={tracker.help ? 'on' : tracker.helpPeek ? 'peek' : 'off'}
		words={tracker.showHelp}
		aria-pressed={tracker.showHelp}
		data-action="help"
		onhold={() => (tracker.helpPeek = true)}
		onrelease={() => (tracker.helpPeek = false)}
		ontap={() => (tracker.help = !tracker.help)}
	/>
	{/if}
</div>

<style>
	/* A soft pulse round the Gifts button while it's being taught. */
	.coach-ring {
		box-shadow: 0 0 0 0 var(--color-sun);
		animation: coach 1.6s ease-out infinite;
	}
	@keyframes coach {
		0% {
			box-shadow: 0 0 0 0 color-mix(in srgb, var(--color-sun) 90%, transparent);
		}
		100% {
			box-shadow: 0 0 0 14px transparent;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.coach-ring {
			animation: none;
			box-shadow: 0 0 0 4px var(--color-sun);
		}
	}
</style>
