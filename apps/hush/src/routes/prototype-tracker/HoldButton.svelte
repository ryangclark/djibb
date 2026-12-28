<script>
	// PROTOTYPE (GH #226): one button of E's action bar, an icon (with its
	// word when Help is on).
	//
	// - Default (Prices, Help): press and hold previews it, letting go ends
	//   the preview, a tap switches it. ClaimsLock's 200 ms hold delay keeps
	//   a tap from flashing the preview.
	// - `instant` (Gifts, round 5): a press shows at once and letting go
	//   hides, so a single tap is a flash. A second press within 0.4 s of
	//   letting go keeps it on, and for 0.6 s after that presses do nothing,
	//   so a third can't undo it. Once on, a press hides it straight away.
	import { onDestroy } from 'svelte';
	import { HOLD_MS } from '$lib/claims/lock.js';

	/** From one press's release to the next press. */
	const AGAIN_MS = 400;
	/** After keeping it on, how long further presses do nothing. */
	const SETTLE_MS = 600;

	/**
	 * @type {{
	 *   label: string,
	 *   Icon: import('svelte').Component<any> | typeof import('@tabler/icons-svelte/icons/lock').default,
	 *   mode: 'off' | 'peek' | 'on',
	 *   words?: boolean,
	 *   dim?: boolean,
	 *   instant?: boolean,
	 *   tab?: boolean,
	 *   onhold: () => void,
	 *   onrelease: () => void,
	 *   ontap: () => void,
	 *   onkeep?: () => void,
	 *   [key: string]: unknown
	 * }}
	 */
	let {
		label,
		Icon,
		mode,
		words = false,
		dim = false,
		instant = false,
		tab = false,
		onhold,
		onrelease,
		ontap,
		onkeep,
		...rest
	} = $props();

	/** @typedef {{ id: number, lit: boolean, held: boolean, dead: boolean, timer?: ReturnType<typeof setTimeout> }} Press */
	let press = /** @type {Press | null} */ (null);
	let lastRelease = -Infinity;
	let quietUntil = -Infinity;
	let lastPointer = -Infinity;

	/** @param {PointerEvent} event */
	function down(event) {
		if (press || (event.pointerType === 'mouse' && event.button !== 0)) return;
		event.preventDefault();
		/** @type {HTMLElement} */ (event.currentTarget).setPointerCapture?.(event.pointerId);
		const now = event.timeStamp;
		/** @type {Press} */
		const p = { id: event.pointerId, lit: mode !== 'off', held: false, dead: now < quietUntil };
		press = p;
		if (p.dead) return;
		if (instant) {
			p.dead = true;
			if (p.lit) return ontap();
			if (onkeep && now - lastRelease <= AGAIN_MS) {
				lastRelease = -Infinity;
				quietUntil = now + SETTLE_MS;
				return onkeep();
			}
			p.dead = false;
			p.held = true;
			return onhold();
		}
		if (p.lit) return;
		p.timer = setTimeout(() => {
			if (press !== p) return;
			p.held = true;
			onhold();
		}, HOLD_MS);
	}

	/** @param {PointerEvent} event */
	function up(event) {
		const p = press;
		if (!p || p.id !== event.pointerId) return;
		end();
		lastPointer = event.timeStamp;
		if (p.dead) return;
		if (p.held) {
			lastRelease = event.timeStamp;
			return onrelease();
		}
		// Slid off before letting go: not a tap.
		const box = /** @type {HTMLElement} */ (event.currentTarget).getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (x < box.left || x > box.right || y < box.top || y > box.bottom) return;
		ontap();
	}

	/** Leaving the window or the screen: a preview never outlives its press. */
	function drop() {
		const held = press?.held;
		end();
		lastRelease = -Infinity;
		if (held) onrelease();
	}
	function end() {
		clearTimeout(press?.timer);
		press = null;
	}
	/** @param {PointerEvent} event */
	function cancel(event) {
		if (press?.id === event.pointerId) drop();
	}
	onDestroy(drop);

	/** The keyboard's or a screen reader's click; a pointer's was `up`. @param {MouseEvent} event */
	function click(event) {
		if (event.detail === 0 && event.timeStamp - lastPointer > 500) ontap();
	}
</script>

<svelte:window onblur={drop} />
<svelte:document onvisibilitychange={() => document.hidden && drop()} />

<button
	type="button"
	aria-label={label}
	class={[
		'flex items-center justify-center rounded-full edge-bold select-none',
		tab
			? 'w-16 flex-col gap-px text-[11px] font-bold'
			: ['h-12 gap-1.5 text-[14px] font-extrabold', words ? 'flex-1 px-3' : 'w-16'],
		mode === 'on' ? 'bg-ink text-sun' : mode === 'peek' ? 'bg-sun text-ink' : 'bg-card text-ink',
		dim && mode === 'off' && 'text-soft'
	]}
	style:touch-action="none"
	style:-webkit-touch-callout="none"
	style:-webkit-user-select="none"
	onpointerdown={down}
	onpointerup={up}
	onpointercancel={cancel}
	onlostpointercapture={cancel}
	oncontextmenu={(e) => e.preventDefault()}
	onclick={click}
	{...rest}
>
	<Icon size={tab ? 29 : 22} stroke={2.4} aria-hidden="true" />
	{#if words || tab}<span aria-hidden="true">{label}</span>{/if}
</button>
