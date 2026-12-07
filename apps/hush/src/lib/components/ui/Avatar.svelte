<script>
	/**
	 * A person's initial on white with an ink outline (look E, GH #200):
	 * a circle on their card, a tilted square in their list's header.
	 * Decorative: their name is always written beside it.
	 *
	 * @type {{ name: string, you?: boolean, shape?: 'circle' | 'tilted' }}
	 */
	let { name, you = false, shape = 'circle' } = $props();

	const initial = $derived(name.trim().charAt(0).toUpperCase() || '?');
</script>

<span
	class={[
		'grid flex-none place-items-center bg-card font-extrabold text-ink',
		shape === 'circle'
			? 'size-9 rounded-full edge-bold text-[17px]'
			: 'size-11 -rotate-6 rounded-[15px] edge-chunky text-[22px]'
	]}
	aria-hidden="true">{you ? '★' : initial}</span
>
