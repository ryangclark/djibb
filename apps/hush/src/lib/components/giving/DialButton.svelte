<script>
	import StageDial from './StageDial.svelte';
	import { nextStage, STAGE_LABEL } from '$lib/giving/stages.js';

	/**
	 * A gift's dial as a control (GH #226): a tap moves it on one stage. One
	 * with a "?" from no Hush list becomes a plan. A Maybe is a link to its
	 * claim sheet, which asks first: other givers see a claim.
	 *
	 * @type {{
	 *   gift: import('$lib/giving/grid.js').TrackerGift,
	 *   ready: boolean,
	 *   onmove: () => void
	 * }} `ready`: the saved stages are in, so it moves on from the real one.
	 */
	let { gift, ready, onmove } = $props();

	const size = 'grid min-h-8 w-7 flex-none place-items-center';
</script>

{#if gift.kind === 'maybe'}
	{#if gift.href && !gift.removed}
		<a
			class={size}
			href={claimHref(gift, 'bought')}
			aria-label="{gift.name}: a Maybe. Claim it and mark it Bought"
			><StageDial stage={null} small /></a
		>
	{:else}
		<span class={size}><StageDial stage={null} small /></span>
	{/if}
{:else}
	<button
		type="button"
		class={[size, 'disabled:opacity-40']}
		disabled={!ready}
		aria-label={!ready
			? `${gift.name}: finding its stage`
			: gift.stage
				? `${gift.name}: ${STAGE_LABEL[gift.stage]}. Move to ${STAGE_LABEL[nextStage(gift.stage)]}`
				: `${gift.name}: not sure yet. Plan it`}
		onclick={onmove}><StageDial stage={gift.stage} small /></button
	>
{/if}

<script module>
	/**
	 * A Maybe's claim sheet, on their list.
	 *
	 * @param {import('$lib/giving/grid.js').TrackerGift} gift
	 * @param {import('$lib/giving/stages.js').Stage} [stage]
	 */
	export const claimHref = (gift, stage) =>
		`${gift.href}?claim=${encodeURIComponent(gift.itemId ?? '')}${stage ? `&stage=${stage}` : ''}`;
</script>
