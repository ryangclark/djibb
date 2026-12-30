<script>
	import IconCheck from '@tabler/icons-svelte/icons/check';

	/**
	 * One choice in a `Menu`. `tone`: `warn` for removing something,
	 * `soft` for Cancel. With `checked` it's an on/off item, or one of a set
	 * with `radio`, ticked while it's on.
	 *
	 * @type {{
	 *   onclick: () => void,
	 *   tone?: 'ink' | 'warn' | 'soft',
	 *   checked?: boolean,
	 *   radio?: boolean,
	 *   disabled?: boolean,
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let {
		onclick,
		tone = 'ink',
		checked,
		radio = false,
		disabled = false,
		children
	} = $props();
</script>

<button
	type="button"
	role={checked === undefined
		? 'menuitem'
		: radio
			? 'menuitemradio'
			: 'menuitemcheckbox'}
	aria-checked={checked}
	{disabled}
	class={[
		'flex w-full items-center justify-between gap-4 px-4 py-3 text-left font-semibold disabled:text-soft disabled:opacity-60',
		tone === 'warn' && 'text-warn',
		tone === 'soft' && 'text-soft'
	]}
	{onclick}
>
	<span class="min-w-0">{@render children()}</span>
	{#if checked}
		<IconCheck size={18} stroke={3} class="flex-none" aria-hidden="true" />
	{/if}
</button>
