<script>
	import { onDestroy, onMount } from 'svelte';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { HINT_MS, IDLE_MS, isField, keyEvent } from '$lib/claims/lock.js';

	/**
	 * Puts the ✓ lock on a screen (Hush ADR 0005, GH #115, #232). While it's
	 * mounted, the tab bar shows the Gifts button (`GiftsButton.svelte`), and
	 * this handles everything that isn't a press on it:
	 *
	 * - hold `M` to peek, `Shift+M` to keep on;
	 * - for a screen reader (and the keyboard's Tab), a plain switch, since a
	 *   hold-and-slide can't be done there; it shows when it has focus;
	 * - auto-off when Hush goes to the background, and after a few minutes
	 *   idle where they start off (`lock.js`).
	 *
	 * @type {{ toggleLabel?: string }}
	 */
	let { toggleLabel = 'Show my claims' } = $props();

	const lock = $derived(claimsLock.state);

	onMount(() => claimsLock.offer());

	// Leaving the window (or the screen) ends a held `M`: a peek never
	// outlives the hold. Releasing never reveals anything.
	const release = () => claimsLock.send({ type: 'release' });
	onDestroy(() => {
		release();
		claimsLock.send({ type: 'unhint' });
	});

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
				Boolean(
					target?.closest?.(
						'input, textarea, select, [role="textbox"], [role="searchbox"]'
					)
				)
		});
		if (e) claimsLock.send(e);
	}

	// Hush going to the background turns them off.
	$effect(() => {
		const hidden = () => {
			if (document.hidden) claimsLock.send({ type: 'auto-off' });
		};
		document.addEventListener('visibilitychange', hidden);
		return () => document.removeEventListener('visibilitychange', hidden);
	});

	// The hint goes away by itself.
	$effect(() => {
		if (!lock.hint) return;
		const timer = setTimeout(
			() => claimsLock.send({ type: 'unhint' }),
			HINT_MS
		);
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
		const events = /** @type {const} */ ([
			'pointerdown',
			'keydown',
			'wheel',
			'touchstart',
			'scroll'
		]);
		for (const name of events)
			window.addEventListener(name, arm, { passive: true, capture: true });
		arm();
		return () => {
			clearTimeout(timer);
			for (const name of events)
				window.removeEventListener(name, arm, { capture: true });
		};
	});
</script>

<svelte:window onkeydown={key} onkeyup={key} onblur={release} />

<button
	type="button"
	role="switch"
	aria-checked={lock.mode !== 'off'}
	class="sr-only focus-visible:not-sr-only focus-visible:mx-4 focus-visible:mt-3.5 focus-visible:block focus-visible:rounded-full focus-visible:edge-bold focus-visible:bg-card focus-visible:px-4 focus-visible:py-2 focus-visible:text-sm focus-visible:font-bold"
	onclick={() => claimsLock.send({ type: 'toggle' })}
>
	{toggleLabel}
</button>
