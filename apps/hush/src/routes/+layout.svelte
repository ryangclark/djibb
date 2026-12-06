<script>
	import '../app.css';
	import { onMount } from 'svelte';
	import { setSessionState } from '$lib/session.svelte';
	import { boot } from '$lib/auth/lifecycle.js';
	import { tokenStore } from '$lib/auth/browser.js';

	let { children } = $props();

	const session = setSessionState();

	// Nothing renders until boot has settled the device's state: a
	// shared-device session that ended must be wiped before any screen
	// can read what it left behind.
	let booted = $state(false);

	onMount(() => {
		/** @type {(() => void) | undefined} */
		let stop;
		boot({ onSignedOutElsewhere: () => window.location.replace('/sign-in') })
			.then((s) => {
				stop = s;
			})
			.catch((err) => {
				// A failed wipe or listener must not leave a blank page. The
				// token check still gates every signed-in screen.
				console.error('Hush boot failed', err);
			})
			.finally(() => {
				booted = true;
				if (tokenStore.read()) session.fetchSession();
			});
		return () => stop?.();
	});
</script>

{#if booted}
	{@render children()}
{/if}
