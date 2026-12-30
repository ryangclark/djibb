<script>
	import StageDial from './StageDial.svelte';
	import { STAGE_LABEL, STAGES } from '$lib/giving/stages.js';

	/** Help on the Giving tab (GH #226): what the dials mean, and what to tap. */
	/** @type {{ board: boolean }} */
	let { board } = $props();
</script>

<div
	class="w-full rounded-card bg-sun px-3.5 py-2.5 text-[13px] font-semibold"
	role="note"
	aria-label="Help"
>
	<p class="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-bold">
		{#each STAGES as s (s)}
			<span class="flex items-center gap-1"><StageDial stage={s} small />{STAGE_LABEL[s]}</span>
		{/each}
		<span class="flex items-center gap-1"><StageDial stage={null} small />Not sure yet</span>
	</p>
	<p class="mt-1">
		{board
			? 'Swipe for each stage. → moves a gift on.'
			: 'Tap a dial to move a gift on, or its name for more. Add “Hat?” if you’re not sure.'}
	</p>
</div>
