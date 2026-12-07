<script>
	import { page } from '$app/state';
	import TheirListScreen from '$lib/components/exchange/TheirListScreen.svelte';

	// Keyed, like the Exchange page: each person's list gets its own screen
	// and subscriptions.
</script>

{#key `${page.params.suffix}/${page.params.slot}`}
	<TheirListScreen suffix={page.params.suffix ?? ''} slot={page.params.slot ?? ''} />
{/key}
