<script>
	import Toast from '$lib/components/ui/Toast.svelte';

	/**
	 * "Removed “Scarf”. Undo" for ten seconds (Hush ADR 0004: removing is
	 * immediate, with a 10-second Undo; ADR 0003 #118: so are Claim and
	 * Unclaim). The parent keys it by toast so a new one restarts the clock.
	 *
	 * @type {{ message: string, onundo: () => void, ondismiss: () => void, ms?: number }}
	 */
	let { message, onundo, ondismiss, ms = 10_000 } = $props();

	$effect(() => {
		const timer = setTimeout(ondismiss, ms);
		return () => clearTimeout(timer);
	});
</script>

<Toast {message} action="Undo" onaction={onundo} />
