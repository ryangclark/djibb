<script>
	// PROTOTYPE (GH #200): the floating variant switcher. Not part of any design.
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { dev } from '$app/environment';

	/** @type {{ variants: readonly { key: string, name: string }[], current: string }} */
	let { variants, current } = $props();

	const index = $derived(variants.findIndex((v) => v.key === current));
	const label = $derived(variants[index] ? `${current} (${variants[index].name})` : current);

	/** @param {number} step */
	function go(step) {
		const next = variants[(index + step + variants.length) % variants.length].key;
		const url = new URL(page.url);
		url.searchParams.set('variant', next);
		goto(url, { replaceState: true, noScroll: true, keepFocus: true });
	}

	/** @param {KeyboardEvent} event */
	function onKeydown(event) {
		const el = /** @type {HTMLElement | null} */ (event.target);
		if (el && (el.closest('input, textarea, select, [contenteditable]'))) return;
		if (event.key === 'ArrowLeft') go(-1);
		if (event.key === 'ArrowRight') go(1);
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if dev}
	<div class="switcher" role="toolbar" aria-label="Prototype variants">
		<button type="button" aria-label="Previous variant" onclick={() => go(-1)}>←</button>
		<span>{label}</span>
		<button type="button" aria-label="Next variant" onclick={() => go(1)}>→</button>
	</div>
{/if}

<style>
	.switcher {
		position: fixed;
		bottom: 14px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 1000;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 8px;
		border-radius: 999px;
		background: #000;
		color: #fff;
		font: 600 13px/1 ui-monospace, Menlo, monospace;
		box-shadow: 0 0 0 2px #ff0, 0 8px 24px #0006;
		white-space: nowrap;
	}
	button {
		width: 32px;
		height: 32px;
		border: 0;
		border-radius: 999px;
		background: #333;
		color: #fff;
		font: inherit;
		cursor: pointer;
	}
</style>
