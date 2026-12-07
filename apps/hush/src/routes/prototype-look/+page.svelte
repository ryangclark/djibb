<!--
  PROTOTYPE, throwaway (GH #200): "What should Hush look like?"
  Four look-and-feel directions of the same four screens (My List, an
  Exchange's people grid, Their list, a sheet + toast), switched by
  ?variant=A|B|C|D, the floating bar, or ←/→. Layout and flow are the ones
  the earlier prototypes settled; only the look changes.
  Round 2 adds E (D calmed for long lists), F (E + the cells token as a
  stamp), G/H (C softened onto forest / sage green), with stress fixtures
  (20-item Their list, 12 people). Add &screen=list to E–H for just the
  long list at phone height.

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
	import VariantE from './variants/VariantE.svelte';
	import VariantG from './variants/VariantG.svelte';
	import { variants } from './fixtures.js';

	const keys = variants.map((v) => v.key);
	const current = $derived.by(() => {
		const v = (page.url.searchParams.get('variant') ?? 'A').toUpperCase();
		return keys.includes(/** @type {any} */ (v)) ? v : 'A';
	});
	// Round 2 (E–H): ?screen=list shows only the long Their list, phone-sized.
	const solo = $derived(page.url.searchParams.get('screen') === 'list');
</script>

<svelte:head><title>PROTOTYPE · Hush look ({current})</title></svelte:head>

<div class={['proto-root', solo && 'solo']}>
	{#if current === 'A'}<VariantA />{/if}
	{#if current === 'B'}<VariantB />{/if}
	{#if current === 'C'}<VariantC />{/if}
	{#if current === 'D'}<VariantD />{/if}
	{#if current === 'E'}<VariantE {solo} />{/if}
	{#if current === 'F'}<VariantE {solo} stamp />{/if}
	{#if current === 'G'}<VariantG {solo} tone="forest" />{/if}
	{#if current === 'H'}<VariantG {solo} tone="sage" />{/if}
</div>

<Switcher {variants} {current} />

<style>
	.proto-root {
		padding-bottom: 72px;
		min-height: 100svh;
	}
	.proto-root.solo {
		padding-bottom: 0;
	}
</style>
