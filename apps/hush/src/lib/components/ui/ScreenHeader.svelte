<script>
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';

	/**
	 * The colour-block header (look E, GH #200): a rounded block of colour
	 * with a chunky ink outline and a hard shadow, at the top of a screen.
	 * Tab screens get a big title; with `back` it's the compact form, with a
	 * round back button. `trailing` sits at the right: a gear, the date
	 * sticker, an avatar.
	 *
	 * Text on the block is always ink (8.7:1 or more on every block colour).
	 *
	 * @type {{
	 *   title: string,
	 *   subtitle?: string,
	 *   over?: string,
	 *   colour?: string,
	 *   back?: { href: string, label: string },
	 *   trailing?: import('svelte').Snippet
	 * }}
	 */
	let {
		title,
		subtitle,
		over,
		colour = 'var(--color-lilac)',
		back,
		trailing
	} = $props();

	// "Clark Christmas · 2026": a no-break space before each " · " (title
	// and subtitle) keeps the dot with the word before it, so it never
	// starts a line.
	// (Accessible-name matching treats it as an ordinary space.)
	/** @param {string} text */
	const keepDots = (text) => text.split(' · ').join(' · ');
</script>

<header
	class={[
		'mx-3 mt-3 flex items-center gap-2.5 rounded-block edge-chunky text-ink shadow-pop-lg',
		back ? 'px-3 py-3.5' : 'px-4.5 pt-5 pb-4.5'
	]}
	style:background={colour}
>
	{#if back}
		<a
			href={back.href}
			class="grid size-9 flex-none place-items-center rounded-full edge-bold bg-card"
			aria-label={back.label}
		>
			<IconChevronLeft size={20} stroke={2.5} aria-hidden="true" />
		</a>
	{/if}
	<div class="min-w-0 flex-1">
		{#if over}<p class="mb-0.5 truncate text-[13px] font-semibold">{over}</p>{/if}
		<h1
			class={[
				'line-clamp-2 leading-[1.1] font-extrabold tracking-tight break-words',
				back ? 'text-[22px]' : 'text-[28px]'
			]}
		>
			{keepDots(title)}
		</h1>
		{#if subtitle}<p class="mt-1.5 text-sm font-semibold">{keepDots(subtitle)}</p>{/if}
	</div>
	{@render trailing?.()}
</header>
