<script>
	import { onMount } from 'svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Note from '$lib/components/ui/Note.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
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

	onMount(() => {
		load(false);
	});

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
</script>

<Sheet title="Link for {slot}" {onclose}>
	<p class="text-[15px] font-medium text-soft">
		Send it to {slot} only. Whoever opens it joins as {slot}.
	</p>

	{#if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{:else if !url}
		<p class="text-sm font-medium text-soft" role="status">Making the link…</p>
	{:else}
		<p
			class="rounded-2xl border-2 border-dashed border-ink bg-paper px-3.5 py-2.5 text-sm font-semibold break-all select-all"
		>
			{url}
		</p>
	{/if}

	{#if status}
		<p class="text-sm font-medium text-soft" role="status">{status}</p>
	{/if}

	{#if url}
		<div class="flex flex-col gap-2.5">
			{#if canShare}
				<Button wide onclick={share}>Send to {slot}…</Button>
			{/if}
			<Button variant={canShare ? 'outline' : 'primary'} wide onclick={copy}>
				{copied ? 'Copy again' : 'Copy link'}
			</Button>
			{#if confirmNew}
				<Note tone="warn">
					<p>The old link will stop working. Make a new one?</p>
					<div class="mt-2 flex gap-2">
						<Button
							variant="outline"
							size="sm"
							class="flex-1 py-2"
							onclick={() => (confirmNew = false)}
						>
							Keep the old one
						</Button>
						<Button
							variant="danger"
							size="sm"
							class="flex-1 py-2"
							disabled={busy}
							onclick={async () => {
								confirmNew = false;
								await load(true);
							}}
						>
							Make a new link
						</Button>
					</div>
				</Note>
			{:else}
				<button
					type="button"
					class="py-2 text-sm font-bold text-soft underline underline-offset-2"
					onclick={() => (confirmNew = true)}
				>
					Make a new link instead
				</button>
			{/if}
		</div>
	{/if}
</Sheet>
