<script>
	import IconX from '@tabler/icons-svelte/icons/x';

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
	 *   onshare: () => void,
	 *   onstop: () => void,
	 *   onclose: () => void
	 * }}
	 */
	let { exchange, myList, busy, error, needsList, onshare, onstop, onclose } =
		$props();

	/** @type {HTMLDialogElement | undefined} */
	let dialog = $state();
	let confirmStop = $state(false);

	/** @param {HTMLDialogElement} node */
	const openModal = (node) => node.showModal();

	/** @param {MouseEvent} event */
	function onBackdrop(event) {
		if (event.target === dialog) dialog?.close();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach openModal}
	{onclose}
	onclick={onBackdrop}
	aria-labelledby="my-list-sheet-title"
	class="mx-auto mt-auto mb-0 w-full max-w-md rounded-t-2xl bg-paper p-0 text-ink backdrop:bg-black/40"
>
	<div
		class="flex flex-col gap-3 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
	>
		<div class="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true"></div>
		<header class="flex items-center justify-between">
			<h2 id="my-list-sheet-title" class="text-lg font-bold">Your list</h2>
			<button
				type="button"
				class="-m-2 p-2 text-soft"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<IconX size={22} aria-hidden="true" />
			</button>
		</header>

		{#if !myList}
			<p class="text-sm text-soft">
				Share your wishlist so everyone in {exchange} can see it. You won’t see
				what anyone gets you.
			</p>
		{:else if myList.visible}
			<p class="text-sm" role="status">
				Everyone in {exchange} can see your wishlist. You won’t see what anyone
				gets you.
			</p>
		{:else if myList.waitingFor === 'owner'}
			<p class="text-sm" role="status">
				Your list is linked, but the others can’t see it. You can edit it, but
				only its owner (or someone they’ve made an admin) can share it.
			</p>
		{:else}
			<p class="text-sm" role="status">
				Your list is linked, but Hush couldn’t share it yet. Try sharing it
				again in a moment.
			</p>
		{/if}

		{#if error}
			<p class="text-sm text-warn" role="alert">{error}</p>
		{/if}

		<div class="flex flex-col gap-2">
			{#if needsList}
				<a
					href="/my-list"
					class="rounded-full bg-accent py-3 text-center font-semibold text-white"
				>
					Go to My List
				</a>
			{:else if !myList}
				<button
					type="button"
					disabled={busy}
					class="rounded-full bg-accent py-3 font-semibold text-white disabled:opacity-60"
					onclick={onshare}
				>
					{busy ? 'Sharing…' : 'Share my list'}
				</button>
			{:else}
				{#if myList.waitingFor === 'service'}
					<button
						type="button"
						disabled={busy}
						class="rounded-full border border-line bg-white py-3 font-semibold disabled:opacity-60"
						onclick={onshare}
					>
						{busy ? 'Sharing…' : 'Try again'}
					</button>
				{/if}
				<a
					href="/my-list"
					class="rounded-full bg-accent py-3 text-center font-semibold text-white"
				>
					Open My List
				</a>
				{#if confirmStop}
					<div class="rounded-xl bg-warn-wash p-3 text-sm text-warn">
						<p>The others won’t be able to see your list here any more.</p>
						<div class="mt-2 flex gap-2">
							<button
								type="button"
								class="flex-1 rounded-full border border-line bg-white py-2 text-ink"
								onclick={() => (confirmStop = false)}
							>
								Keep sharing
							</button>
							<button
								type="button"
								disabled={busy}
								class="flex-1 rounded-full bg-warn py-2 font-semibold text-white disabled:opacity-60"
								onclick={() => {
									confirmStop = false;
									onstop();
								}}
							>
								Stop sharing
							</button>
						</div>
					</div>
				{:else}
					<button
						type="button"
						class="py-2 text-sm text-soft"
						onclick={() => (confirmStop = true)}
					>
						Stop sharing it here
					</button>
				{/if}
			{/if}
		</div>
	</div>
</dialog>
