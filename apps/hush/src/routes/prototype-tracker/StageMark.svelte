<script>
	// PROTOTYPE (GH #226): a gift's stage as a small dial that fills a
	// quarter at a time: ○ planned, then bought, arrived, wrapped, ✓ given.
	// An idea is a dashed ring: not a plan yet.
	import { STAGES } from './tracker.svelte.js';

	/** @type {{ stage: import('./tracker.svelte.js').Stage, idea?: boolean, size?: number }} */
	let { stage, idea = false, size = 18 } = $props();
	const turn = $derived(STAGES.indexOf(stage) * 25);
</script>

<span
	class={[
		'grid flex-none place-items-center rounded-full border-ink leading-none font-extrabold text-sun',
		size > 14 ? 'border-2' : 'border-[1.5px]',
		idea && 'border-dashed'
	]}
	style:width="{size}px"
	style:height="{size}px"
	style:font-size="{size * 0.6}px"
	style:background={turn ? `conic-gradient(var(--color-ink) ${turn}%, var(--color-card) 0)` : 'var(--color-card)'}
	aria-hidden="true">{stage === 'given' ? '✓' : ''}</span
>
