<script>
	import IconLock from '@tabler/icons-svelte/icons/lock';
	import IconLockOpen from '@tabler/icons-svelte/icons/lock-open';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { onDestroy } from 'svelte';
	import { HINT_MS, HOLD_MS, IDLE_MS, isField, keyEvent } from '$lib/claims/lock.js';

	/**
	 * The ✓ lock's control (Hush ADR 0005, GH #115): an unlock-style track.
	 * Hold the knob to peek; hold and slide it to the end to keep them on;
	 * one tap on the lit track turns them off. A tap while off shows the hint.
	 * Hold `M` to peek, `Shift+M` to keep on. For a screen reader (and the
	 * keyboard's Tab), a plain "Show my claims" switch does the same, since a
	 * hold-and-slide can't be done there; it shows when it has focus.
	 *
	 * It also turns them off when Hush goes to the background, and after a
	 * few minutes idle where they start off (`lock.js`).
	 *
	 * @type {{ noun?: string, toggleLabel?: string }}
	 */
	let { noun = 'your claims', toggleLabel = 'Show my claims' } = $props();

	const lock = $derived(claimsLock.state);
	const lit = $derived(lock.mode !== 'off');
	const label = $derived(
		lock.mode === 'on'
			? `Showing ${noun} · tap to hide`
			: lock.mode === 'peek'
				? 'Slide to keep them on'
				: lock.hint
					? 'Hold to peek · slide to keep on'
					: `${noun[0].toUpperCase()}${noun.slice(1)} are hidden`
	);

	/** @type {HTMLDivElement | undefined} */
	let track = $state();
	let knobX = $state(0);

	/**
	 * The press in progress: where it started, how far the knob can go,
	 * whether it has become a hold (peeking), and whether it began lit
	 * (then it can only be a tap that turns them off).
	 *
	 * @type {{ x0: number, max: number, held: boolean, lit: boolean, timer?: ReturnType<typeof setTimeout> } | null}
	 */
	let press = null;

	/** @param {PointerEvent} event */
	function down(event) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		event.preventDefault();
		/** @type {HTMLElement} */ (event.currentTarget).setPointerCapture?.(event.pointerId);
		const width = track?.clientWidth ?? 0;
		press = { x0: event.clientX, max: Math.max(0, width - 52), held: false, lit };
		if (lit) return;
		const p = press;
		p.timer = setTimeout(() => {
			if (press !== p) return;
			p.held = true;
			claimsLock.send({ type: 'hold' });
		}, HOLD_MS);
	}

	/** @param {PointerEvent} event */
	function move(event) {
		const p = press;
		if (!p || p.lit) return;
		knobX = Math.max(0, Math.min(p.max, event.clientX - p.x0));
		// Sliding is holding: no need to wait out the timer.
		if (!p.held && knobX > 8) {
			clearTimeout(p.timer);
			p.held = true;
			claimsLock.send({ type: 'hold' });
		}
		if (p.held && p.max > 0 && knobX >= p.max - 4) {
			claimsLock.send({ type: 'slide' });
			end();
		}
	}

	function up() {
		const p = press;
		if (!p) return;
		end();
		claimsLock.send(p.lit || !p.held ? { type: 'tap' } : { type: 'release' });
	}

	function cancel() {
		if (!press) return;
		end();
		claimsLock.send({ type: 'release' });
	}

	// Leaving the window (or the screen) ends any press or held `M`: a peek
	// never outlives the hold. Releasing never reveals anything.
	function blurred() {
		end();
		claimsLock.send({ type: 'release' });
	}
	onDestroy(blurred);

	function end() {
		clearTimeout(press?.timer);
		press = null;
		knobX = 0;
	}

	/** @param {KeyboardEvent} event */
	function key(event) {
		const target = /** @type {Element | null} */ (event.target);
		const e = keyEvent({
			type: /** @type {'keydown' | 'keyup'} */ (event.type),
			key: event.key,
			shiftKey: event.shiftKey,
			repeat: event.repeat,
			modifier: event.ctrlKey || event.metaKey || event.altKey,
			inField:
				isField(/** @type {HTMLElement | null} */ (target)) ||
				Boolean(target?.closest?.('input, textarea, select, [role="textbox"], [role="searchbox"]'))
		});
		if (e) claimsLock.send(e);
	}

	// Hush going to the background turns them off.
	$effect(() => {
		const hidden = () => {
			if (document.hidden) {
				end();
				claimsLock.send({ type: 'auto-off' });
			}
		};
		document.addEventListener('visibilitychange', hidden);
		return () => document.removeEventListener('visibilitychange', hidden);
	});

	// The hint goes away by itself.
	$effect(() => {
		if (!lock.hint) return;
		const timer = setTimeout(() => claimsLock.send({ type: 'unhint' }), HINT_MS);
		return () => clearTimeout(timer);
	});

	// A few minutes idle with them kept on where they start off, or with a
	// peek somehow still on (a key-up the page never got).
	$effect(() => {
		const keptOn = lock.mode === 'on' && lock.fallback === 'off';
		if (!keptOn && lock.mode !== 'peek') return;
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

<svelte:window onkeydown={key} onkeyup={key} onblur={blurred} />

<div class="relative mx-4 mt-3.5">
	<!-- For a screen reader or the keyboard: the same lock, as a plain switch. -->
	<button
		type="button"
		role="switch"
		aria-checked={lit}
		class="sr-only focus-visible:not-sr-only focus-visible:mb-2 focus-visible:block focus-visible:rounded-full focus-visible:edge-bold focus-visible:bg-card focus-visible:px-4 focus-visible:py-2 focus-visible:text-sm focus-visible:font-bold"
		onclick={() => claimsLock.send({ type: 'toggle' })}>{toggleLabel}</button
	>
	<div
		bind:this={track}
		aria-hidden="true"
		data-claims-lock
		class={[
			'relative flex h-12 items-center rounded-full edge-bold px-1 select-none',
			lock.mode === 'on' ? 'bg-mint' : lock.mode === 'peek' ? 'bg-sun' : 'bg-card'
		]}
		style:touch-action="none"
		style:-webkit-touch-callout="none"
		onpointerdown={down}
		onpointermove={move}
		onpointerup={up}
		onpointercancel={cancel}
		onlostpointercapture={cancel}
	>
		<span
			class="pointer-events-none absolute inset-x-12 truncate text-center text-sm font-bold"
			>{label}</span
		>
		<div
			data-claims-lock-knob
			class="pointer-events-none relative z-1 grid size-10 flex-none place-items-center rounded-full bg-ink text-sun shadow-pop-sm"
			style:transform="translateX({knobX}px)"
		>
			{#if lit}
				<IconLockOpen size={20} stroke={2.25} />
			{:else}
				<IconLock size={20} stroke={2.25} />
			{/if}
		</div>
	</div>
</div>
