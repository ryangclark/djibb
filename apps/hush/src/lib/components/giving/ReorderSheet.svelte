<script>
	import { flip } from 'svelte/animate';
	import IconArrowDown from '@tabler/icons-svelte/icons/arrow-down';
	import IconArrowUp from '@tabler/icons-svelte/icons/arrow-up';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { personColour } from '$lib/exchange/personColour.js';

	/**
	 * The giver's own order of people (GH #226). The grid follows as they
	 * move; the caller saves it when this closes.
	 *
	 * @type {{
	 *   people: { key: string, name: string, colourId: string }[],
	 *   onorder: (keys: string[]) => void,
	 *   onclose: () => void
	 * }}
	 */
	let { people, onorder, onclose } = $props();

	const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
	let said = $state('');

	/** @param {number} from @param {number} to */
	function move(from, to) {
		const keys = people.map((p) => p.key);
		keys.splice(to, 0, ...keys.splice(from, 1));
		said = `${people[from].name} is number ${to + 1}`;
		onorder(keys);
	}

	const round =
		'grid size-10 place-items-center rounded-full edge-thin bg-card disabled:opacity-30';
</script>

<Sheet title="Your order" {onclose}>
	<ol class="[&>li+li]:border-t [&>li+li]:border-hair">
		{#each people as p, i (p.key)}
			<li
				class="flex items-center gap-1.5 bg-card py-1.5"
				animate:flip={{ duration: calm ? 0 : 150 }}
			>
				<span
					class="mr-1 size-4 flex-none rounded-full edge-thin"
					style:background={personColour(p.colourId)}
				></span>
				<span class="min-w-0 flex-1 truncate font-bold">{p.name}</span>
				{#if i > 1}
					<button
						type="button"
						class="px-2 py-2 text-sm font-bold underline"
						aria-label="Put {p.name} first"
						onclick={() => move(i, 0)}>First</button
					>
				{/if}
				<button
					type="button"
					class={round}
					disabled={i === 0}
					aria-label="Move {p.name} up"
					onclick={() => move(i, i - 1)}
					><IconArrowUp size={17} stroke={2.5} aria-hidden="true" /></button
				>
				<button
					type="button"
					class={round}
					disabled={i === people.length - 1}
					aria-label="Move {p.name} down"
					onclick={() => move(i, i + 1)}
					><IconArrowDown size={17} stroke={2.5} aria-hidden="true" /></button
				>
			</li>
		{/each}
	</ol>
	<p class="sr-only" role="status">{said}</p>
</Sheet>
