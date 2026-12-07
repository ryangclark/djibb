<script>
	import IconX from '@tabler/icons-svelte/icons/x';
	import { shareText } from '$lib/exchange/exchange.js';

	/**
	 * One person's join link, sent one to one (Hush ADR 0002 GH #117): the
	 * phone's share sheet, or copy (and copy again until it is used). A new
	 * link kills the old one. Hush sends nothing itself, and the link is
	 * never logged.
	 *
	 * @type {{
	 *   slot: string,
	 *   exchange: string,
	 *   getLink: (reissue: boolean) => Promise<{ url: string } | { error: string }>,
	 *   onclose: () => void
	 * }}
	 */
	let { slot, exchange, getLink, onclose } = $props();

	/** @type {HTMLDialogElement | undefined} */
	let dialog = $state();
	/** @type {string | null} */
	let url = $state(null);
	/** @type {string | null} */
	let error = $state(null);
	/** @type {string | null} */
	let status = $state(null);
	let copied = $state(false);
	let confirmNew = $state(false);
	let busy = $state(false);

	const canShare =
		typeof navigator !== 'undefined' && typeof navigator.share === 'function';
	const text = $derived(shareText(slot, exchange));

	/** @param {boolean} reissue */
	async function load(reissue) {
		busy = true;
		error = null;
		const got = await getLink(reissue);
		busy = false;
		if ('error' in got) {
			error = got.error;
			return;
		}
		url = got.url;
		if (reissue) {
			copied = false;
			status = 'New link ready. The old one no longer works.';
		}
	}

	/** @param {HTMLDialogElement} node */
	const openModal = (node) => {
		node.showModal();
		load(false);
	};

	async function share() {
		if (!url) return;
		try {
			await navigator.share({ title: exchange, text, url });
			status = `Sent. Only ${slot} should open it.`;
		} catch (err) {
			// Closing the share sheet isn't an error worth showing.
			if (/** @type {Error} */ (err)?.name !== 'AbortError') {
				status = 'Couldn’t open sharing. Copy the link instead.';
			}
		}
	}

	async function copy() {
		if (!url) return;
		try {
			await navigator.clipboard.writeText(`${text}\n${url}`);
			copied = true;
			status = `Copied. Paste it into a message to ${slot} only.`;
		} catch {
			status = 'Couldn’t copy. Press and hold the link to copy it.';
		}
	}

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
	aria-labelledby="link-sheet-title"
	class="mx-auto mt-auto mb-0 w-full max-w-md rounded-t-2xl bg-paper p-0 text-ink backdrop:bg-black/40"
>
	<div
		class="flex flex-col gap-3 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
	>
		<div class="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true"></div>
		<header class="flex items-center justify-between">
			<h2 id="link-sheet-title" class="text-lg font-bold">
				Link for {slot}
			</h2>
			<button
				type="button"
				class="-m-2 p-2 text-soft"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<IconX size={22} aria-hidden="true" />
			</button>
		</header>

		<p class="text-sm text-soft">
			Send it to {slot} only. Whoever opens it joins as {slot}.
		</p>

		{#if error}
			<p class="text-sm text-warn" role="alert">{error}</p>
		{:else if !url}
			<p class="text-sm text-soft" role="status">Making the link…</p>
		{:else}
			<p
				class="rounded-lg border border-line bg-white px-3 py-2.5 text-sm break-all select-all"
			>
				{url}
			</p>
		{/if}

		{#if status}
			<p class="text-sm text-soft" role="status">{status}</p>
		{/if}

		{#if url}
			<div class="flex flex-col gap-2">
				{#if canShare}
					<button
						type="button"
						class="rounded-full bg-accent py-3 font-semibold text-white"
						onclick={share}
					>
						Send to {slot}…
					</button>
				{/if}
				<button
					type="button"
					class={[
						'rounded-full py-3 font-semibold',
						canShare ? 'border border-line bg-white' : 'bg-accent text-white'
					]}
					onclick={copy}
				>
					{copied ? 'Copy again' : 'Copy link'}
				</button>
				{#if confirmNew}
					<div class="rounded-xl bg-warn-wash p-3 text-sm text-warn">
						<p>The old link will stop working. Make a new one?</p>
						<div class="mt-2 flex gap-2">
							<button
								type="button"
								class="flex-1 rounded-full border border-line bg-white py-2 text-ink"
								onclick={() => (confirmNew = false)}
							>
								Keep the old one
							</button>
							<button
								type="button"
								disabled={busy}
								class="flex-1 rounded-full bg-warn py-2 font-semibold text-white disabled:opacity-60"
								onclick={async () => {
									confirmNew = false;
									await load(true);
								}}
							>
								Make a new link
							</button>
						</div>
					</div>
				{:else}
					<button
						type="button"
						class="py-2 text-sm text-soft"
						onclick={() => (confirmNew = true)}
					>
						Make a new link instead
					</button>
				{/if}
			</div>
		{/if}
	</div>
</dialog>
