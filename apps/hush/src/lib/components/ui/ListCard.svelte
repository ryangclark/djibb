<script>
	/**
	 * The quiet middle of look E (GH #200): one white card holding a list's
	 * rows, with hairline dividers between them and no per-row outline or
	 * shadow, so a long list stays calm. Its children are the `<li>` rows;
	 * `ListRowText` lays out a row's name and details.
	 *
	 * @type {{ label: string, children: import('svelte').Snippet }}
	 */
	let { label, children } = $props();
</script>

<!-- No overflow clipping: a row's ⋮ menu hangs below it. -->
<ul
	aria-label={label}
	class="mx-3 rounded-card border-[1.5px] border-line bg-card py-0.5 [&>li+li]:border-t [&>li+li]:border-hair"
>
	{@render children()}
</ul>
