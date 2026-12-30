<script>
	/**
	 * A ⋮ menu's popover (look E, GH #200): a white card with an ink outline
	 * over a click-away layer. The caller places it (`class`) and fills it
	 * with `MenuItem`s; Escape and a tap outside call `onclose`.
	 *
	 * @type {{
	 *   onclose: () => void,
	 *   class?: import('svelte/elements').ClassValue,
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let { onclose, class: place, children } = $props();

	/** Into the menu as it opens, so Escape and Tab work. @param {HTMLElement} node */
	const focus = (node) => node.focus({ preventScroll: true });

	/** @param {KeyboardEvent} event */
	function onKeydown(event) {
		if (event.key === 'Escape') onclose();
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="fixed inset-0 z-20" onclick={onclose}></div>
<div
	{@attach focus}
	role="menu"
	tabindex="-1"
	onkeydown={onKeydown}
	class={[
		'absolute z-30 overflow-hidden outline-none rounded-card edge-bold bg-card text-left shadow-pop [&>*+*]:border-t [&>*+*]:border-hair',
		place
	]}
>
	{@render children()}
</div>
