<script>
	// PROTOTYPE (GH #232, round 8): Gifts, by press and slide.
	// Press: gifts show, and a short rail grows up out of the button. Let go:
	// they hide. Slide up to the top of the rail: they stay on, right then,
	// without waiting for the release. While they're on, a press hides them.
	// A quick tap is a flash, so it also says how to do more.
	import { onDestroy } from 'svelte';
	import IconChevronUp from '@tabler/icons-svelte/icons/chevron-up';
	import LockEye from './LockEye.svelte';

	/** How far the button can ride up, and how far counts as the top. */
	const RAIL = 52;
	const PIN_AT = 40;
	/** A press shorter than this was a tap, not a look. */
	const TAP_MS = 300;
	const TIP_MS = 3_000;

	/** @type {{ mode: 'off' | 'peek' | 'on', onhold: () => void, onrelease: () => void, ontap: () => void, onpin: () => void }} */
	let { mode, onhold, onrelease, ontap, onpin } = $props();

	let press = /** @type {{ id: number, y0: number, t0: number } | null} */ (null);
	let held = $state(false);
	let up = $state(0);
	let tip = $state(false);

	$effect(() => {
		if (!tip) return;
		const timer = setTimeout(() => (tip = false), TIP_MS);
		return () => clearTimeout(timer);
	});

	/** @param {PointerEvent} event */
	function down(event) {
		if (press || (event.pointerType === 'mouse' && event.button !== 0)) return;
		event.preventDefault();
		tip = false;
		if (mode !== 'off') return ontap();
		/** @type {HTMLElement} */ (event.currentTarget).setPointerCapture?.(event.pointerId);
		press = { id: event.pointerId, y0: event.clientY, t0: event.timeStamp };
		held = true;
		onhold();
	}
	/** @param {PointerEvent} event */
	function move(event) {
		if (!press || press.id !== event.pointerId) return;
		up = Math.max(0, Math.min(RAIL, press.y0 - event.clientY));
		if (up < PIN_AT) return;
		end();
		onpin();
	}
	/** @param {PointerEvent} event */
	function let_go(event) {
		if (!press || press.id !== event.pointerId) return;
		tip = event.timeStamp - press.t0 < TAP_MS;
		end();
		onrelease();
	}
	/** A peek never outlives its press. */
	function drop() {
		if (!press) return;
		end();
		onrelease();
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
	{#if tip}
		<p
			class="pointer-events-none absolute right-0 bottom-full z-30 mb-3 rounded-2xl edge-bold bg-sun px-3.5 py-2 text-[14px] leading-tight font-extrabold whitespace-nowrap shadow-pop-sm"
		>
			Hold to peek · slide up to keep on
		</p>
	{/if}
	<!-- The rail: only there while it's pressed. -->
	<div class="rail" class:held style:--rail="{RAIL}px" data-rail>
		<IconChevronUp size={20} stroke={3} />
		<span>Keep on</span>
	</div>
	<button
		type="button"
		tabindex="-1"
		data-action="gifts"
		class={[
			'absolute inset-0 flex flex-col items-center justify-center gap-px rounded-full edge-bold text-[11px] font-bold select-none',
			mode === 'on' ? 'bg-ink text-sun' : mode === 'peek' ? 'bg-sun text-ink' : 'bg-card text-ink'
		]}
		class:snap={!held}
		style:transform="translateY({-up}px)"
		style:touch-action="none"
		style:-webkit-touch-callout="none"
		style:-webkit-user-select="none"
		onpointerdown={down}
		onpointermove={move}
		onpointerup={let_go}
		onpointercancel={drop}
		onlostpointercapture={drop}
		oncontextmenu={(e) => e.preventDefault()}
	>
		<LockEye {mode} size={29} />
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
