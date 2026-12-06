<script>
	/**
	 * "Removed “Scarf”. Undo" for ten seconds (Hush ADR 0004: removing is
	 * immediate, with a 10-second Undo). The parent keys it by toast so a new
	 * one restarts the clock.
	 *
	 * @type {{ message: string, onundo: () => void, ondismiss: () => void, ms?: number }}
	 */
	let { message, onundo, ondismiss, ms = 10_000 } = $props();

	$effect(() => {
		const timer = setTimeout(ondismiss, ms);
		return () => clearTimeout(timer);
	});
</script>

<div
	role="status"
	class="pointer-events-auto flex items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg"
>
	<span class="min-w-0 truncate">{message}</span>
	<button type="button" class="font-bold text-[#c9bbff]" onclick={onundo}
		>Undo</button
	>
</div>
