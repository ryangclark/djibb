<script>
	// PROTOTYPE (GH #226): a mock of the name opening (Hush ADR 0005): the
	// one-time, full-screen moment a giver first sees who they got, with the
	// countdown to that Exchange's day. Tap to open it, then on into Giving.
	import Button from '$lib/components/ui/Button.svelte';
	import { EXCHANGES, daysTo } from './tracker.svelte.js';

	/** @type {{ onstart: () => void, onhome: () => void }} */
	let { onstart, onhome } = $props();

	const exchange = /** @type {import('./tracker.svelte.js').Exchange} */ (
		EXCHANGES.find((e) => e.kind === 'assigned')
	);
	const days = daysTo(exchange.date);
	const day = new Date(exchange.date + 'T00:00:00Z').toLocaleDateString(undefined, {
		weekday: 'long',
		month: 'long',
		day: 'numeric',
		timeZone: 'UTC'
	});

	let opened = $state(false);
	let shown = $state(days);

	/** The number races down to the days left, easing as it lands. */
	$effect(() => {
		if (!opened || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		const from = days + 40;
		const start = performance.now();
		shown = from;
		let frame = requestAnimationFrame(function step(now) {
			const t = Math.min(1, (now - start) / 1400);
			shown = Math.round(from + (days - from) * (1 - (1 - t) ** 3));
			if (t < 1) frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
	});

	const colours = ['sun', 'teal', 'coral', 'sky', 'mint', 'pink'];
	const confetti = Array.from({ length: 22 }, (_, i) => ({
		left: (i * 37 + 5) % 100,
		delay: (i % 7) * 0.12,
		turn: (i % 2 ? 1 : -1) * (180 + i * 23),
		colour: `var(--color-${colours[i % colours.length]})`
	}));

	/** @param {HTMLElement} node */
	const focus = (node) => node.focus();
</script>

<div
	role="dialog"
	aria-modal="true"
	aria-label="Your name for {exchange.name}"
	class="fixed inset-0 z-50 mx-auto flex max-w-md flex-col items-center justify-center gap-5 overflow-hidden bg-lilac px-6 text-center text-ink"
>
	{#if !opened}
		<p class="text-lg font-bold">{exchange.name}</p>
		<h2 class="text-[40px] leading-none font-extrabold">You’ve got a name!</h2>
		<!-- A little gift checks nobody's behind you: glance left, glance
		     right, then a relieved hop. About two seconds, once. -->
		<svg class="peeker" viewBox="0 0 120 124" width="150" height="155" aria-hidden="true">
			<g class="body">
				<rect x="30" y="112" width="14" height="8" rx="4" class="ink" />
				<rect x="76" y="112" width="14" height="8" rx="4" class="ink" />
				<rect x="22" y="50" width="76" height="64" rx="12" class="box" />
				<rect x="16" y="40" width="88" height="18" rx="7" class="box" />
				<rect x="54" y="40" width="12" height="18" class="ribbon" />
				<g class="bow">
					<ellipse cx="47" cy="31" rx="13" ry="9" transform="rotate(-18 47 31)" class="ribbon" />
					<ellipse cx="73" cy="31" rx="13" ry="9" transform="rotate(18 73 31)" class="ribbon" />
					<circle cx="60" cy="36" r="6" class="ribbon" />
				</g>
				<g class="face">
					<circle cx="43" cy="80" r="11" class="eye" />
					<circle cx="77" cy="80" r="11" class="eye" />
					<g class="pupils">
						<circle cx="43" cy="81" r="5" class="ink" />
						<circle cx="77" cy="81" r="5" class="ink" />
					</g>
					<!-- Wary while it looks, relieved once it's sure. -->
					<g class="brows wary">
						<path d="M33 66 L52 70" />
						<path d="M87 66 L68 70" />
					</g>
					<g class="brows relieved">
						<path d="M34 65 Q43 60 52 64" />
						<path d="M68 64 Q77 60 86 65" />
					</g>
					<path class="mouth worried" d="M54 100 Q60 97 66 100" />
					<path class="mouth smile" d="M51 97 Q60 107 69 97" />
				</g>
			</g>
		</svg>
		<p class="line text-[15px] font-semibold">Is anyone looking over your shoulder?</p>
		<button
			{@attach focus}
			type="button"
			class="open rounded-full edge-chunky bg-ink px-7 py-4 text-xl font-extrabold text-sun shadow-pop"
			onclick={() => (opened = true)}>Open it</button
		>
	{:else}
		{#each confetti as c, i (i)}
			<span
				class="confetti"
				aria-hidden="true"
				style:left="{c.left}%"
				style:background={c.colour}
				style:animation-delay="{c.delay}s"
				style:--turn="{c.turn}deg"
			></span>
		{/each}
		<p class="text-lg font-bold">You’re giving to</p>
		<h2 class="name -mt-3 text-[60px] leading-none font-extrabold">Priya</h2>
		<div
			class="number grid size-56 place-content-center rounded-full edge-chunky bg-sun shadow-pop-xl"
			role="img"
			aria-label="{days} days to go"
		>
			<span class="text-[104px] leading-[0.85] font-extrabold tabular-nums">{shown}</span>
			<span class="text-xl font-extrabold">days to go</span>
		</div>
		<p class="text-[15px] font-bold">{exchange.name}<br />{day}</p>
		<div class="flex w-full flex-col items-center gap-3">
			<Button wide size="lg" onclick={onstart}>Start planning</Button>
			<button type="button" class="p-2 text-[15px] font-bold underline" onclick={onhome}>All your exchanges</button>
		</div>
	{/if}
</div>

<style>
	/* The peeker: 2.2 s, once. */
	.peeker {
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
	.brows,
	.mouth {
		fill: none;
	}
	.body,
	.pupils,
	.brows,
	.bow {
		transform-box: fill-box;
		transform-origin: 50% 100%;
		animation: 2.2s ease-in-out both;
	}
	.body {
		animation-name: peek-body;
	}
	.pupils {
		transform-origin: 50% 50%;
		animation-name: peek-eyes;
	}
	.brows {
		animation-name: peek-brows;
	}
	.bow {
		transform-origin: 50% 80%;
		animation-name: peek-bow;
	}
	.worried,
	.brows.wary {
		animation: peek-worried 2.2s step-end both;
	}
	.smile,
	.brows.relieved {
		animation: peek-smile 2.2s step-end both;
	}
	.line,
	.open {
		animation: peek-in 0.4s ease-out both;
	}
	.line {
		animation-delay: 0.9s;
	}
	.open {
		animation-delay: 1.9s;
	}
	@keyframes peek-body {
		0% {
			transform: translateY(14px) scale(0.85);
		}
		10%,
		16% {
			transform: none;
		}
		24%,
		38% {
			transform: translateX(-7px) rotate(-8deg);
		}
		48%,
		64% {
			transform: translateX(7px) rotate(8deg);
		}
		74% {
			transform: none;
		}
		82% {
			transform: translateY(-10px);
		}
		90%,
		100% {
			transform: none;
		}
	}
	@keyframes peek-eyes {
		0%,
		16% {
			transform: none;
		}
		24%,
		38% {
			transform: translateX(-5px);
		}
		48%,
		64% {
			transform: translateX(5px);
		}
		72%,
		100% {
			transform: none;
		}
	}
	@keyframes peek-brows {
		0%,
		16% {
			transform: none;
		}
		22%,
		66% {
			transform: translateY(3px);
		}
		74%,
		100% {
			transform: translateY(-2px);
		}
	}
	@keyframes peek-bow {
		0%,
		74% {
			transform: none;
		}
		82% {
			transform: rotate(-10deg) scale(1.08);
		}
		90%,
		100% {
			transform: none;
		}
	}
	@keyframes peek-worried {
		0% {
			opacity: 1;
		}
		74% {
			opacity: 0;
		}
	}
	@keyframes peek-smile {
		0% {
			opacity: 0;
		}
		74% {
			opacity: 1;
		}
	}
	@keyframes peek-in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
	.number {
		transform: rotate(-6deg);
		animation: land 0.7s cubic-bezier(0.2, 1.6, 0.4, 1) both;
	}
	.name {
		animation: pop 0.5s cubic-bezier(0.2, 1.8, 0.4, 1) both;
	}
	.confetti {
		position: absolute;
		top: -20px;
		width: 12px;
		height: 18px;
		border: 1.5px solid var(--color-ink);
		border-radius: 3px;
		animation: fall 2.4s ease-in both;
	}
	@keyframes fall {
		to {
			transform: translateY(105vh) rotate(var(--turn));
		}
	}
	@keyframes land {
		from {
			transform: scale(0) rotate(40deg);
		}
	}
	@keyframes pop {
		from {
			transform: scale(0.4);
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.number,
		.name,
		.body,
		.pupils,
		.brows,
		.bow,
		.line,
		.open {
			animation: none;
		}
		.worried,
		.brows.wary {
			animation: none;
			opacity: 0;
		}
		.smile,
		.brows.relieved {
			animation: none;
		}
		.confetti {
			display: none;
		}
	}
</style>
