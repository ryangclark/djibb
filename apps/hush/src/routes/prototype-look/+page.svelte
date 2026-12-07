<!--
  PROTOTYPE, throwaway (GH #200): "What should Hush look like?"
  Four look-and-feel directions of the same four screens (My List, an
  Exchange's people grid, Their list, a sheet + toast), switched by
  ?variant=A|B|C|D, the floating bar, or ←/→. Layout and flow are the ones
  the earlier prototypes settled; only the look changes.

  Run:  npm --prefix apps/hush run prototype:look
        (vite dev on 5199 with a placeholder VITE_DJIBB_ORIGIN; the root
        layout needs one set, but nothing here talks to djibb)
  Open: http://localhost:5199/prototype-look?variant=A
  No sign-in, no djibb, no persistence; dev builds only.
-->
<script>
	import { page } from '$app/state';
	import Switcher from './Switcher.svelte';
	import VariantA from './variants/VariantA.svelte';
	import VariantB from './variants/VariantB.svelte';
	import VariantC from './variants/VariantC.svelte';
	import VariantD from './variants/VariantD.svelte';
	import { variants } from './fixtures.js';

	const keys = variants.map((v) => v.key);
	const current = $derived.by(() => {
		const v = (page.url.searchParams.get('variant') ?? 'A').toUpperCase();
		return keys.includes(/** @type {any} */ (v)) ? v : 'A';
	});
</script>

<svelte:head><title>PROTOTYPE · Hush look ({current})</title></svelte:head>

<div class="proto-root">
	{#if current === 'A'}<VariantA />{/if}
	{#if current === 'B'}<VariantB />{/if}
	{#if current === 'C'}<VariantC />{/if}
	{#if current === 'D'}<VariantD />{/if}
</div>

<Switcher {variants} {current} />

<style>
	.proto-root {
		padding-bottom: 72px;
		min-height: 100svh;
	}
</style>
