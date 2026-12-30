<script>
	import { STAGES } from '$lib/giving/stages.js';

	/**
	 * A gift's stage as a small dial that fills a quarter at a time (GH
	 * #226): ○ planned, then bought, arrived, wrapped, ✓ given. A Maybe
	 * (`stage` null) is a dashed ring: not a plan yet. Its button or link
	 * says the stage in words.
	 *
	 * @type {{ stage: import('$lib/giving/stages.js').Stage | null }}
	 */
	let { stage } = $props();
	const turn = $derived(stage ? STAGES.indexOf(stage) * 25 : 0);
</script>

<span
	class={[
		'grid size-5 flex-none place-items-center rounded-full border-2 border-ink text-xs leading-none font-extrabold text-sun',
		!stage && 'border-dashed'
	]}
	style:background={turn
		? `conic-gradient(var(--color-ink) ${turn}%, var(--color-card) 0)`
		: 'var(--color-card)'}
	data-stage={stage ?? 'maybe'}
	aria-hidden="true">{stage === 'given' ? '✓' : ''}</span
>
