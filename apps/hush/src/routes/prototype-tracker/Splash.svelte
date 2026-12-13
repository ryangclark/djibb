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
		<p class="text-[15px] font-semibold">Is anyone looking over your shoulder?</p>
		<button
			{@attach focus}
			type="button"
			class="rounded-full edge-chunky bg-ink px-7 py-4 text-xl font-extrabold text-sun shadow-pop"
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
		.name {
			animation: none;
		}
		.confetti {
			display: none;
		}
	}
</style>
