<script>
	import { page } from '$app/state';
	import ExchangeScreen from '$lib/components/exchange/ExchangeScreen.svelte';

	// SvelteKit reuses this page between `/exchanges/A` and `/exchanges/B`;
	// keying on the suffix gives each Exchange its own screen, subscription
	// and service state.
</script>

{#key page.params.suffix}
	<ExchangeScreen suffix={page.params.suffix ?? ''} />
{/key}
