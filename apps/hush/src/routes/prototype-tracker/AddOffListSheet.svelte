<script>
	// PROTOTYPE (GH #226): "+ something not on their list". A gift for
	// someone that isn't on any Wishlist: it lives only in your Giving List.
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import { tracker, EXCHANGES } from './tracker.svelte.js';

	/** @type {{ person?: string, onclose: () => void }} */
	let { person = tracker.people[0].key, onclose } = $props();

	// svelte-ignore state_referenced_locally
	let who = $state(person);
	let what = $state('');
	let est = $state('');
	let exchange = $derived(tracker.people.find((p) => p.key === who)?.exchanges[0] ?? 'none');

	/** @type {Sheet | undefined} */
	let sheet = $state();

	/** @param {SubmitEvent} event */
	function save(event) {
		event.preventDefault();
		if (!what.trim()) return;
		tracker.addOffList({
			person: who,
			exchange,
			name: what.trim(),
			est: est ? Number(est.replace(/[^0-9.]/g, '')) : null
		});
		sheet?.close();
	}
</script>

<Sheet bind:this={sheet} title="Not on their list" {onclose} onsubmit={save}>
	<p class="text-[15px] font-medium text-soft">
		Only you see this. It isn’t added to their list, and nobody else’s claims change.
	</p>
	<label class="flex flex-col gap-1 text-sm font-bold"
		>For
		<select class="field" bind:value={who}>
			{#each tracker.people as p (p.key)}<option value={p.key}>{p.name}</option>{/each}
		</select></label
	>
	<label class="flex flex-col gap-1 text-sm font-bold"
		>What is it?
		<!-- svelte-ignore a11y_autofocus -->
		<input class="field" bind:value={what} placeholder="A wool scarf" autofocus /></label
	>
	<div class="flex gap-2">
		<label class="flex flex-1 flex-col gap-1 text-sm font-bold"
			>About
			<input class="field w-full" bind:value={est} inputmode="decimal" placeholder="$30" /></label
		>
		<label class="flex flex-[2] flex-col gap-1 text-sm font-bold"
			>For which exchange
			<select class="field w-full" bind:value={exchange}>
				<option value="none">No exchange</option>
				{#each EXCHANGES as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
			</select></label
		>
	</div>
	<Button type="submit" wide>Add it</Button>
</Sheet>
