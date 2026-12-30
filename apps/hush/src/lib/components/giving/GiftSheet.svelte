<script>
	import Button from '$lib/components/ui/Button.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import StageDial from './StageDial.svelte';
	import { claimHref } from './DialButton.svelte';
	import { giftLabel } from '$lib/giving/grid.js';
	import { STAGE_LABEL, STAGES } from '$lib/giving/stages.js';

	/**
	 * One gift, opened from the grid (GH #226): its whole name, what Hush
	 * knows of it, and any stage in one tap. Unclaiming is on their list,
	 * as ever. The person's page takes this over when it's built.
	 *
	 * @type {{
	 *   gift: import('$lib/giving/grid.js').TrackerGift,
	 *   exchange: string,
	 *   ready: boolean,
	 *   onstage: (stage: import('$lib/giving/stages.js').Stage) => void,
	 *   onremove: () => void,
	 *   onclose: () => void
	 * }} `exchange`: the name of the one it's for, or `''`.
	 */
	let { gift, exchange, ready, onstage, onremove, onclose } = $props();

	const details = $derived(
		[
			gift.person && `For ${gift.person}`,
			exchange,
			gift.price,
			gift.removed ? 'Removed from their list' : ''
		]
			.filter(Boolean)
			.join(' · ')
	);
</script>

<Sheet title={giftLabel(gift)} {onclose}>
	<p class="-mt-1 text-[15px] font-medium break-words text-soft">{details}</p>
	{#if gift.note}<p class="break-words whitespace-pre-line">“{gift.note}”</p>{/if}

	{#if gift.kind === 'maybe'}
		{#if gift.href && !gift.removed}
			<Button wide href={claimHref(gift)} aria-label="Claim {gift.name}">Claim</Button>
		{/if}
	{:else}
		<div
			class="flex rounded-2xl edge-thin p-0.5"
			role="group"
			aria-label="Stage"
		>
			{#each STAGES as s (s)}
				<button
					type="button"
					aria-pressed={gift.stage === s}
					disabled={!ready}
					class={[
						'flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl py-2 text-xs font-extrabold disabled:opacity-40',
						gift.stage === s && 'bg-sun'
					]}
					onclick={() => gift.stage !== s && onstage(s)}
					><StageDial stage={s} />{STAGE_LABEL[s]}</button
				>
			{/each}
		</div>
	{/if}

	{#if gift.href}
		<Button variant="outline" wide href={gift.href}
			>{gift.person ? `See ${gift.person}’s list` : 'See their list'}</Button
		>
	{/if}
	{#if gift.kind !== 'claim'}
		<Button
			variant="outline"
			size="sm"
			tone="warn"
			class="self-center"
			onclick={onremove}
			>{gift.kind === 'maybe' ? 'Not a Maybe any more' : 'Remove'}</Button
		>
	{/if}
</Sheet>
