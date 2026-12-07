<script>
	/**
	 * One choice in a `Menu`. `tone`: `warn` for removing something,
	 * `soft` for Cancel.
	 *
	 * @type {{
	 *   onclick: () => void,
	 *   tone?: 'ink' | 'warn' | 'soft',
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let { onclick, tone = 'ink', children } = $props();
</script>

<button
	type="button"
	role="menuitem"
	class={[
		'block w-full px-4 py-3 text-left font-semibold',
		tone === 'warn' && 'text-warn',
		tone === 'soft' && 'text-soft'
	]}
	{onclick}
>
	{@render children()}
</button>
