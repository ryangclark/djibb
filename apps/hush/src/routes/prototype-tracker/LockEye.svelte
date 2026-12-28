<script>
	// PROTOTYPE (GH #232, round 8): the ✓ lock's icon, a padlock with an eye
	// in it. Two facts, two parts: the eye says whether gifts show, the
	// shackle whether they stay showing.
	//   off   locked, eye shut
	//   peek  still locked, eye open
	//   on    unlocked, eye open
	import { claimsLock } from '$lib/claims/lock.svelte.js';

	// A solid body with the eye cut out of it: as an outline, at this size,
	// it read as a shopping bag. `cut` is the colour behind it.
	/** @type {{ size?: number, cut?: string, mode?: 'off' | 'peek' | 'on', [key: string]: unknown }} */
	let { size = 30, cut, mode, stroke: _, ...rest } = $props();
	const m = $derived(mode ?? claimsLock.state.mode);
	const behind = $derived(
		cut ?? { off: 'var(--color-card)', peek: 'var(--color-sun)', on: 'var(--color-ink)' }[m]
	);
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 28 28"
	fill="none"
	stroke="currentColor"
	stroke-width="3"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	data-look={m}
	{...rest}
>
	<path class="shackle" class:up={m === 'on'} d="M7.5 13 V7.9 a6.5 6.5 0 0 1 13 0 V13" />
	<rect x="3" y="11.5" width="22" height="16" rx="3.6" fill="currentColor" stroke="none" />
	<g class="open" class:shut={m === 'off'} stroke="none">
		<path d="M7 19.5 Q14 12.5 21 19.5 Q14 26.5 7 19.5 Z" fill={behind} />
		<circle cx="14" cy="19.5" r="2.2" fill="currentColor" />
	</g>
	<g class="lashes" class:gone={m !== 'off'} stroke={behind} stroke-width="2">
		<path d="M8.8 18 Q14 22.6 19.2 18" />
		<path d="M10.4 20.1 l-1 1.6 M14 20.6 v2 M17.6 20.1 l1 1.6" />
	</g>
</svg>

<style>
	svg {
		overflow: visible;
		flex: none;
	}
	.shackle {
		transform-origin: 7.5px 13px;
		transition: transform 0.22s cubic-bezier(0.2, 1.8, 0.4, 1);
	}
	.shackle.up {
		transform: rotate(-26deg);
	}
	.open {
		transform-origin: 14px 19.5px;
		transition: transform 0.14s ease-out;
	}
	.open.shut {
		transform: scaleY(0);
		opacity: 0;
	}
	.lashes.gone {
		opacity: 0;
	}
	@media (prefers-reduced-motion: reduce) {
		.shackle,
		.open {
			transition: none;
		}
	}
</style>
