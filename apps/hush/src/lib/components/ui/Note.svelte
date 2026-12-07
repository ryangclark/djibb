<script>
	/**
	 * A short note in a pale box (look E, GH #200): `info` on sun-wash,
	 * `warn` on warn-wash. Pass `role` ("status", "alert") when it reports
	 * something that just happened.
	 *
	 * @type {{
	 *   tone?: 'info' | 'warn',
	 *   role?: 'status' | 'alert',
	 *   class?: import('svelte/elements').ClassValue,
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let { tone = 'info', role, class: extra, children } = $props();
</script>

<div
	{role}
	class={[
		'rounded-2xl border-[1.5px] px-3.5 py-2.5 text-sm font-medium',
		tone === 'warn' ? 'border-warn/40 bg-warn-wash text-warn' : 'border-ink/15 bg-sun-wash text-ink',
		extra
	]}
>
	{@render children()}
</div>
