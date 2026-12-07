<script>
	import Button from '$lib/components/ui/Button.svelte';
	import Note from '$lib/components/ui/Note.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { CLAIMS_OFF_WORKSPACE } from '$lib/exchange/exchange.js';

	/**
	 * Your own list in this Exchange (S5, issue #133): share it, see whether
	 * the others can, or stop sharing. Opened from your own card.
	 *
	 * @type {{
	 *   exchange: string,
	 *   myList: { id: string, visible: boolean, waitingFor: 'owner' | 'service' | null } | null,
	 *   busy: boolean,
	 *   error: string | null,
	 *   needsList: boolean,
	 *   claimsOff?: 'workspace' | null,
	 *   onshare: () => void,
	 *   onstop: () => void,
	 *   onclose: () => void
	 * }}
	 */
	let {
		exchange,
		myList,
		busy,
		error,
		needsList,
		claimsOff = null,
		onshare,
		onstop,
		onclose
	} = $props();

	let confirmStop = $state(false);
</script>

<Sheet title="Your list" {onclose}>
	{#if !myList}
		<p class="text-[15px] font-medium text-soft">
			Share your wishlist so everyone in {exchange} can see it. You won’t see
			what anyone gets you.
		</p>
	{:else if myList.visible}
		<p class="text-[15px] font-medium" role="status">
			Everyone in {exchange} can see your wishlist. You won’t see what anyone
			gets you.
		</p>
	{:else if myList.waitingFor === 'owner'}
		<p class="text-[15px] font-medium" role="status">
			Your list is linked, but the others can’t see it. You can edit it, but
			only its owner (or someone they’ve made an admin) can share it.
		</p>
	{:else}
		<p class="text-[15px] font-medium" role="status">
			Your list is linked, but Hush couldn’t share it yet. Try sharing it
			again in a moment.
		</p>
	{/if}

	{#if claimsOff === 'workspace'}
		<Note role="status">
			<p class="font-bold">Claims are off for your list.</p>
			<p>{CLAIMS_OFF_WORKSPACE}</p>
		</Note>
	{/if}

	{#if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{/if}

	<div class="flex flex-col gap-2.5">
		{#if needsList}
			<Button href="/my-list" wide>Go to My List</Button>
		{:else if !myList}
			<Button wide disabled={busy} onclick={onshare}>
				{busy ? 'Sharing…' : 'Share my list'}
			</Button>
		{:else}
			{#if myList.waitingFor === 'service'}
				<Button variant="outline" wide disabled={busy} onclick={onshare}>
					{busy ? 'Sharing…' : 'Try again'}
				</Button>
			{/if}
			<Button href="/my-list" wide>Open My List</Button>
			{#if confirmStop}
				<Note tone="warn">
					<p>The others won’t be able to see your list here any more.</p>
					<div class="mt-2 flex gap-2">
						<Button
							variant="outline"
							size="sm"
							class="flex-1 py-2"
							onclick={() => (confirmStop = false)}
						>
							Keep sharing
						</Button>
						<Button
							variant="danger"
							size="sm"
							class="flex-1 py-2"
							disabled={busy}
							onclick={() => {
								confirmStop = false;
								onstop();
							}}
						>
							Stop sharing
						</Button>
					</div>
				</Note>
			{:else}
				<button
					type="button"
					class="py-2 text-sm font-bold text-soft underline underline-offset-2"
					onclick={() => (confirmStop = true)}
				>
					Stop sharing it here
				</button>
			{/if}
		{/if}
	</div>
</Sheet>
