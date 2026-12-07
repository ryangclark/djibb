<script>
	/**
	 * A section's heading inside a screen (look E, GH #200), with an
	 * optional count in an ink pill: "Their list ⑥".
	 *
	 * @type {{ title: string, count?: number }}
	 */
	let { title, count } = $props();
</script>

<h2 class="mx-4 mt-4 mb-2 flex items-center gap-2 text-[17px] font-extrabold">
	{title}
	{#if count !== undefined}
		<!-- Read as "Their list (6)": the pill is for the eye only. -->
		<span
			class="rounded-full bg-ink px-2.5 py-px text-[12.5px] font-bold text-sun"
			aria-hidden="true">{count}</span
		>
		<span class="sr-only">({count})</span>
	{/if}
</h2>
