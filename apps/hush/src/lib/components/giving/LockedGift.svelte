<script>
	import GiftsCue from '$lib/components/claims/GiftsCue.svelte';

	/**
	 * The Giving tab while gifts are hidden (Hush ADR 0005, GH #232). It
	 * replaces the list rather than masking it: even masked, a list shows who
	 * you're giving to. The gift box keeps its eyes shut, sneaks one open and
	 * shuts it again, once (about 2.6 s).
	 *
	 * @type {{ still?: boolean }} `still`: it has already sneaked its look.
	 */
	let { still = false } = $props();
</script>

<div class="flex flex-col items-center px-8 pt-16 text-center">
	<svg
		viewBox="0 0 120 124"
		width="132"
		height="136"
		aria-hidden="true"
		class:still
	>
		<g class="body">
			<rect x="30" y="112" width="14" height="8" rx="4" class="ink" />
			<rect x="76" y="112" width="14" height="8" rx="4" class="ink" />
			<rect x="22" y="50" width="76" height="64" rx="12" class="box" />
			<rect x="16" y="40" width="88" height="18" rx="7" class="box" />
			<rect x="54" y="40" width="12" height="18" class="ribbon" />
			<ellipse
				cx="47"
				cy="31"
				rx="13"
				ry="9"
				transform="rotate(-18 47 31)"
				class="ribbon"
			/>
			<ellipse
				cx="73"
				cy="31"
				rx="13"
				ry="9"
				transform="rotate(18 73 31)"
				class="ribbon"
			/>
			<circle cx="60" cy="36" r="6" class="ribbon" />
			<!-- Squeezed shut, > <, on purpose: playful, not asleep or sad. -->
			<path class="line" d="M35 73 L50 80 L35 87" />
			<path class="line shut" d="M85 73 L70 80 L85 87" />
			<g class="sneak">
				<circle cx="77" cy="80" r="11" class="eye" />
				<circle cx="74" cy="81" r="5" class="ink" />
			</g>
			<path class="line" d="M52 97 Q60 105 68 97" />
		</g>
	</svg>
	<h2 class="mt-5 text-[22px] leading-tight font-extrabold">
		Your gifts are hidden
	</h2>
	<p class="mt-1.5 max-w-64 text-[15px] font-medium text-soft">
		Hold <GiftsCue /> to peek. Slide it up to keep them showing.
	</p>
</div>

<style>
	svg {
		overflow: visible;
		stroke: var(--color-ink);
		stroke-width: 3.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.box {
		fill: var(--color-sun);
	}
	.ribbon {
		fill: var(--color-coral);
	}
	.eye {
		fill: #fff;
	}
	.ink {
		fill: var(--color-ink);
		stroke: none;
	}
	.line {
		fill: none;
	}
	.body {
		transform-origin: 60px 118px;
		animation: lean 2.6s ease-in-out both;
	}
	.sneak {
		opacity: 0;
		animation: sneak 2.6s step-end both;
	}
	.shut {
		animation: shut 2.6s step-end both;
	}
	@keyframes lean {
		0%,
		30%,
		78%,
		100% {
			transform: none;
		}
		42%,
		62% {
			transform: rotate(5deg);
		}
		70% {
			transform: scale(1.05, 0.93);
		}
	}
	@keyframes sneak {
		0%,
		66%,
		100% {
			opacity: 0;
		}
		38% {
			opacity: 1;
		}
	}
	@keyframes shut {
		0%,
		66%,
		100% {
			opacity: 1;
		}
		38% {
			opacity: 0;
		}
	}
	.still .body,
	.still .sneak,
	.still .shut {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.body,
		.sneak,
		.shut {
			animation: none;
		}
	}
</style>
