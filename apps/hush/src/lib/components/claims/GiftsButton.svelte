<script>
	import { onDestroy } from 'svelte';
	import IconChevronUp from '@tabler/icons-svelte/icons/chevron-up';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { PIN_AT, RAIL, TAP_MS } from '$lib/claims/lock.js';
	import LockEye from './LockEye.svelte';

	/**
	 * The ✓ lock's button (Hush ADR 0005, GH #232), beside the tabs on screens
	 * that have the lock. Press: gifts show, and a short rail rises out of the
	 * button. Let go: they hide. Slide up the rail: they stay on at once,
	 * without waiting for the release. While they're on, a press hides them.
	 * A quick tap is only a flash, so it also shows the hint.
	 *
	 * For pointers only: the keys and the screen-reader switch are in
	 * `ClaimsLock.svelte`.
	 */
	const lock = $derived(claimsLock.state);
	const mode = $derived(lock.mode);

	/** The press in progress. @type {{ id: number, y0: number, t0: number } | null} */
	let press = null;
	let held = $state(false);
	/** How far up the rail the button has followed the finger. */
	let up = $state(0);

	/** @param {PointerEvent} event */
	function down(event) {
		if (press || (event.pointerType === 'mouse' && event.button !== 0)) return;
		event.preventDefault();
		if (mode !== 'off') return claimsLock.send({ type: 'tap' });
		/** @type {HTMLElement} */ (event.currentTarget).setPointerCapture?.(
			event.pointerId
		);
		press = { id: event.pointerId, y0: event.clientY, t0: event.timeStamp };
		held = true;
		claimsLock.send({ type: 'hold' });
	}

	/** @param {PointerEvent} event */
	function move(event) {
		if (press?.id !== event.pointerId) return;
		up = Math.max(0, Math.min(RAIL, press.y0 - event.clientY));
		if (up < PIN_AT) return;
		end();
		claimsLock.send({ type: 'slide' });
	}

	/** @param {PointerEvent} event */
	function letGo(event) {
		if (press?.id !== event.pointerId) return;
		const tapped = event.timeStamp - press.t0 < TAP_MS;
		drop();
		// Hidden again by now, so a tap shows the hint.
		if (tapped) claimsLock.send({ type: 'tap' });
	}

	/** A peek never outlives its press, however the press ends. */
	function drop() {
		if (!press) return;
		end();
		claimsLock.send({ type: 'release' });
	}

	function end() {
		press = null;
		held = false;
		up = 0;
	}
	onDestroy(drop);
</script>

<svelte:window onblur={drop} />
<svelte:document onvisibilitychange={() => document.hidden && drop()} />

<div class="relative w-16 self-stretch" aria-hidden="true">
	{#if lock.hint}
		<p
			class="pointer-events-none absolute right-0 bottom-full z-30 mb-3 rounded-2xl edge-bold bg-sun px-3.5 py-2 text-[14px] leading-tight font-extrabold whitespace-nowrap shadow-pop-sm"
		>
			Hold to peek · slide up to keep on
		</p>
	{/if}
	<!-- The rail: only there while it’s pressed. -->
	<div class="rail" class:held style:--rail="{RAIL}px" data-gifts-rail>
		<IconChevronUp size={20} stroke={3} />
		<span>Keep on</span>
	</div>
	<button
		type="button"
		tabindex="-1"
		data-gifts-button
		class={[
			'absolute inset-0 flex flex-col items-center justify-center gap-px rounded-full edge-bold text-[11px] font-bold select-none',
			mode === 'on'
				? 'bg-ink text-sun'
				: mode === 'peek'
					? 'bg-sun text-ink'
					: 'bg-card text-ink'
		]}
		class:snap={!held}
		style:transform="translateY({-up}px)"
		style:touch-action="none"
		style:-webkit-touch-callout="none"
		style:-webkit-user-select="none"
		onpointerdown={down}
		onpointermove={move}
		onpointerup={letGo}
		onpointercancel={drop}
		onlostpointercapture={drop}
		oncontextmenu={(e) => e.preventDefault()}
	>
		<LockEye {mode} />
		Gifts
	</button>
</div>

<style>
	.rail {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding-top: 7px;
		border-radius: 32px;
		background: var(--color-ink);
		color: var(--color-sun);
		font-size: 11px;
		font-weight: 800;
		line-height: 1.1;
		white-space: nowrap;
		pointer-events: none;
		opacity: 0;
		transition:
			top 0.16s ease-out,
			opacity 0.1s;
	}
	.rail.held {
		top: calc(-1 * var(--rail));
		opacity: 1;
	}
	.snap {
		transition: transform 0.18s cubic-bezier(0.2, 1.5, 0.4, 1);
	}
	@media (prefers-reduced-motion: reduce) {
		.rail,
		.snap {
			transition: none;
		}
	}
</style>
