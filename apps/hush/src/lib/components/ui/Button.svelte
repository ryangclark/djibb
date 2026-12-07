<script>
	/**
	 * Hush's button (look E, GH #200). A link when given `href`.
	 *
	 * - `primary`: ink with sun text, chunky outline and a hard shadow. The
	 *   one main action on a screen or sheet.
	 * - `outline`: white with an ink outline. Second choices, and (at `sm`)
	 *   the quiet per-row buttons a long list needs, like Claim.
	 * - `icon`: a round sun button holding just an icon; give it an
	 *   `aria-label`.
	 * - `danger`: the confirming step of something that can't be taken back.
	 *
	 * `tone: 'warn'` gives an `outline` button warn text, for a first step
	 * toward something destructive (Sign out).
	 *
	 * @type {{
	 *   variant?: 'primary' | 'outline' | 'icon' | 'danger',
	 *   size?: 'sm' | 'md' | 'lg',
	 *   tone?: 'ink' | 'warn',
	 *   wide?: boolean,
	 *   href?: string,
	 *   class?: import('svelte/elements').ClassValue,
	 *   children?: import('svelte').Snippet,
	 *   [key: string]: unknown
	 * }}
	 */
	let {
		variant = 'primary',
		size = 'md',
		tone = 'ink',
		wide = false,
		href,
		class: extra,
		children,
		...rest
	} = $props();

	const classes = $derived([
		'inline-flex items-center justify-center gap-1.5 rounded-full font-extrabold',
		'transition-transform active:translate-x-px active:translate-y-px',
		'disabled:pointer-events-none disabled:opacity-60',
		variant === 'primary' && 'edge-chunky bg-ink text-sun shadow-pop',
		variant === 'danger' && 'edge-chunky bg-warn text-white',
		variant === 'icon' && 'edge-chunky bg-sun text-ink shadow-pop',
		variant === 'outline' && [
			size === 'sm' ? 'edge-thin bg-card' : 'edge-chunky bg-card',
			tone === 'warn' ? 'text-warn' : 'text-ink'
		],
		variant === 'icon'
			? size === 'sm'
				? 'size-9'
				: 'size-11'
			: size === 'sm'
				? 'px-3.5 py-1 text-sm'
				: size === 'lg'
					? 'px-5 py-3.5 text-lg'
					: 'px-4.5 py-2.5 text-base',
		wide && 'w-full',
		extra
	]);
</script>

{#if href}
	<a {href} class={classes} {...rest}>{@render children?.()}</a>
{:else}
	<button type="button" class={classes} {...rest}>{@render children?.()}</button>
{/if}
