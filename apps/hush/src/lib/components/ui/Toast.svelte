<script>
	/**
	 * The yellow toast (look E, GH #200): a short message and, optionally,
	 * one action, like "Removed “Scarf”. Undo". Only the look: the caller
	 * owns the timer.
	 *
	 * @type {{ message: string, action?: string, onaction?: () => void }}
	 */
	let { message, action, onaction } = $props();
</script>

<div
	role="status"
	class={[
		'pointer-events-auto flex -rotate-1 items-center justify-between gap-3 rounded-full edge-chunky bg-sun py-1.5 pl-4 text-[15px] font-semibold text-ink shadow-pop',
		action && onaction ? 'pr-1.5' : 'pr-4'
	]}
>
	<span class="min-w-0 truncate">{message}</span>
	{#if action && onaction}
		<button
			type="button"
			class="flex-none rounded-full bg-ink px-3.5 py-1.5 font-extrabold text-sun"
			onclick={onaction}>{action}</button
		>
	{/if}
</div>
