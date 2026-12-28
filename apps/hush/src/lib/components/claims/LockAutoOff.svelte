<script>
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { IDLE_MS } from '$lib/claims/lock.js';

	/**
	 * The ✓ lock's auto-off (Hush ADR 0005): gifts kept on are hidden again
	 * when Hush goes to the background, and after a few minutes idle, where
	 * they start off (`lock.js`).
	 *
	 * In the app shell, not in `ClaimsLock`: "kept on" lasts for a whole
	 * Exchange, and its own page has no lock on it. Run only where the lock
	 * shows, it would miss someone who put the phone down there, and the next
	 * list they opened would show their gifts.
	 */
	const lock = $derived(claimsLock.state);

	// Hush going to the background turns them off.
	$effect(() => {
		const hidden = () => {
			if (document.hidden) claimsLock.send({ type: 'auto-off' });
		};
		document.addEventListener('visibilitychange', hidden);
		return () => document.removeEventListener('visibilitychange', hidden);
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
