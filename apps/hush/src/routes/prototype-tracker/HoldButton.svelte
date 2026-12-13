<script>
	// PROTOTYPE (GH #226): one button of E's action bar. Press and hold
	// previews it and letting go ends the preview; a tap switches it. With
	// `ondouble`, switching on takes a double tap, and a lone tap only says so.
	// Once on, a press can only be the tap that switches it off, as in
	// ClaimsLock. Its 200 ms hold delay is ClaimsLock's too.
	import { onDestroy } from 'svelte';
	import { HOLD_MS } from '$lib/claims/lock.js';

	/** From one tap's release to the next tap's press. */
	const DOUBLE_MS = 400;
	/** After a double tap, how long further taps do nothing: a third can't undo it. */
	const SETTLE_MS = 600;

	/**
	 * @type {{
	 *   label: string,
	 *   Icon: typeof import('@tabler/icons-svelte/icons/lock').default,
	 *   mode: 'off' | 'peek' | 'on',
	 *   dim?: boolean,
	 *   onhold: () => void,
	 *   onrelease: () => void,
	 *   ontap: () => void,
	 *   ondouble?: () => void,
	 *   [key: string]: unknown
	 * }}
	 */
	let { label, Icon, mode, dim = false, onhold, onrelease, ontap, ondouble, ...rest } = $props();

	/** @type {{ id: number, lit: boolean, held: boolean, dead: boolean, timer?: ReturnType<typeof setTimeout> } | null} */
	let press = null;
	let lastTap = -Infinity;
	let quietUntil = -Infinity;
	let lastPointer = -Infinity;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let lone;

	/** @param {PointerEvent} event */
	function down(event) {
		if (press || (event.pointerType === 'mouse' && event.button !== 0)) return;
		event.preventDefault();
		/** @type {HTMLElement} */ (event.currentTarget).setPointerCapture?.(event.pointerId);
		const now = event.timeStamp;
		const p = { id: event.pointerId, lit: mode !== 'off', held: false, dead: now < quietUntil };
		press = p;
		if (p.dead || p.lit) return;
		if (ondouble && now - lastTap <= DOUBLE_MS) {
			// The second tap counts as it lands, however long it's held.
			clearTimeout(lone);
			lastTap = -Infinity;
			quietUntil = now + SETTLE_MS;
			p.dead = true;
			ondouble();
			return;
		}
		press.timer = setTimeout(() => {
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
		if (p.held) return onrelease();
		// Slid off before letting go: not a tap.
		const box = /** @type {HTMLElement} */ (event.currentTarget).getBoundingClientRect();
		const { clientX: x, clientY: y } = event;
		if (x < box.left || x > box.right || y < box.top || y > box.bottom) return;
		if (p.lit || !ondouble) return ontap();
		// Wait to see whether it's the first of two.
		lastTap = event.timeStamp;
		lone = setTimeout(() => mode === 'off' && ontap(), DOUBLE_MS);
	}

	/** Leaving the window or the screen: a preview never outlives its hold. */
	function drop() {
		const held = press?.held;
		end();
		clearTimeout(lone);
		lastTap = -Infinity;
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
	class={[
		'flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full edge-bold text-[14px] font-extrabold select-none',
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
	<Icon size={19} stroke={2.4} aria-hidden="true" />
	{label}
</button>
