<script>
	// PROTOTYPE (GH #226): the floating variant switcher. Not part of any design.
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { dev } from '$app/environment';

	/** @type {{ variants: readonly { key: string, name: string }[], current: string }} */
	let { variants, current } = $props();

	const index = $derived(variants.findIndex((v) => v.key === current));
	const label = $derived(variants[index] ? `${current} · ${variants[index].name}` : current);

	/** @param {number} step */
	function go(step) {
		const next = variants[(index + step + variants.length) % variants.length].key;
		const url = new URL(page.url);
		url.searchParams.set('v', next);
		goto(url, { replaceState: true, noScroll: true, keepFocus: true });
	}

	/** @param {KeyboardEvent} event */
	function onKeydown(event) {
		const el = /** @type {HTMLElement | null} */ (event.target);
		if (el && el.closest('input, textarea, select, [contenteditable]')) return;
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
		/* Pinned to the top: the bottom belongs to the design now (the ✓ lock
		   and the tab bar), and it has to be judged without this in the way. */
		position: sticky;
		top: 0;
		height: var(--proto-top);
		z-index: 1000;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 0 6px;
		background: #000;
		color: #ff0;
		font: 600 12px/1 ui-monospace, Menlo, monospace;
		white-space: nowrap;
	}
	span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	button {
		flex: none;
		width: 56px;
		height: 30px;
		border: 0;
		border-radius: 999px;
		background: #333;
		color: #fff;
		font: inherit;
		cursor: pointer;
	}
</style>
