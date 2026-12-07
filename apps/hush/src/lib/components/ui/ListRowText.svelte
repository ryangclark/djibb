<script>
	/**
	 * A list row's words (look E, GH #200): the name, clamped at two lines
	 * unless `full`, and a soft line of details under it. `struck` is for
	 * what's no longer wanted (received, taken).
	 *
	 * @type {{
	 *   name: string,
	 *   meta?: string,
	 *   struck?: boolean,
	 *   full?: boolean
	 * }}
	 */
	let { name, meta = '', struck = false, full = false } = $props();
</script>

<span
	class={[
		// Not `block` alongside the clamp: Tailwind emits `.block` later, and
		// its display:block would undo line-clamp's -webkit-box.
		'text-base font-semibold break-words',
		full ? 'block' : 'line-clamp-2',
		struck && 'text-soft line-through'
	]}>{name}</span
>
{#if meta}
	<span class="block truncate text-[13.5px] font-medium text-soft">{meta}</span>
{/if}
