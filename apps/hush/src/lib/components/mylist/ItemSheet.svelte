<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import IconMinus from '@tabler/icons-svelte/icons/minus';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconX from '@tabler/icons-svelte/icons/x';
	import { formatItemFields } from '$lib/records/itemFields.js';

	/**
	 * The short bottom sheet for adding or editing one item (Hush ADR 0004,
	 * GH #123): name, price, how many, links, then notes. Notes and extra
	 * links open on demand.
	 *
	 * @type {{
	 *   initial: import('$lib/wishlist/items.js').Draft | null,
	 *   title: string,
	 *   submitLabel: string,
	 *   onsave: (draft: import('$lib/wishlist/items.js').Draft) => Promise<string | null>,
	 *   onclose: () => void
	 * }}
	 */
	let { initial, title, submitLabel, onsave, onclose } = $props();

	/** @type {HTMLDialogElement | undefined} */
	let dialog = $state();

	// A fresh form per open: the parent remounts the sheet for each item.
	// svelte-ignore state_referenced_locally
	const start = initial;
	let name = $state(start?.name ?? '');
	let price = $state(start?.fields.price ?? '');
	let notes = $state(start?.fields.notes ?? '');
	let links = $state(
		start?.fields.links.length ? [...start.fields.links] : ['']
	);
	let openEnded = $state(start ? start.want.count === null : false);
	let count = $state(start?.want.count ?? 1);
	let showNotes = $state(Boolean(start?.fields.notes));
	const extra = start?.fields.extra ?? [];

	/** @type {string | null} */
	let error = $state(null);
	let saving = $state(false);

	const fields = $derived({ notes, links, price, extra });
	const tooLong = $derived(
		formatItemFields(fields).length > TEXT_LIMITS.item.description
	);

	/** Open as a modal as soon as it's in the page. @param {HTMLDialogElement} node */
	const openModal = (node) => node.showModal();

	/** @param {SubmitEvent} event */
	async function save(event) {
		event.preventDefault();
		if (!name.trim()) {
			error = 'Give it a name.';
			return;
		}
		if (tooLong) return;
		saving = true;
		error = await onsave({
			name,
			fields: { notes, links: links.filter((l) => l.trim()), price, extra },
			want: { count: openEnded ? null : count }
		});
		saving = false;
		if (!error) dialog?.close();
	}

	/**
	 * Close, unless a save is in flight: closing then would unmount the
	 * sheet and lose any error the save comes back with.
	 */
	function dismiss() {
		if (!saving) dialog?.close();
	}

	/** @param {Event} event Escape key. */
	function onCancel(event) {
		if (saving) event.preventDefault();
	}

	/** @param {MouseEvent} event */
	function onBackdrop(event) {
		if (event.target === dialog) dismiss();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach openModal}
	{onclose}
	oncancel={onCancel}
	onclick={onBackdrop}
	aria-labelledby="item-sheet-title"
	class="mx-auto mt-auto mb-0 max-h-[90svh] w-full max-w-md rounded-t-2xl bg-paper p-0 text-ink backdrop:bg-black/40"
>
	<form
		onsubmit={save}
		class="flex flex-col gap-3 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
	>
		<div class="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true"></div>
		<header class="flex items-center justify-between">
			<h2 id="item-sheet-title" class="text-lg font-bold">{title}</h2>
			<button
				type="button"
				class="-m-2 p-2 text-soft"
				aria-label="Close"
				disabled={saving}
				onclick={dismiss}
			>
				<IconX size={22} aria-hidden="true" />
			</button>
		</header>

		<label class="flex flex-col gap-1 text-xs text-soft">
			Name
			<!-- svelte-ignore a11y_autofocus -->
			<input
				bind:value={name}
				required
				autofocus={!start}
				maxlength={TEXT_LIMITS.item.name}
				autocomplete="off"
				placeholder="Rain jacket, blue, size M"
				class="rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink"
			/>
		</label>

		<div class="flex gap-3">
			<label class="flex flex-1 flex-col gap-1 text-xs text-soft">
				Price
				<input
					bind:value={price}
					autocomplete="off"
					placeholder="about $30"
					class="rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink"
				/>
			</label>

			<fieldset class="flex flex-col gap-1 text-xs text-soft">
				<legend class="mb-1">How many</legend>
				<div class="flex items-center gap-1">
					<button
						type="button"
						class="rounded-lg border border-line bg-white p-2.5 text-ink disabled:opacity-40"
						aria-label="Fewer"
						disabled={openEnded || count <= 1}
						onclick={() => (count = Math.max(1, count - 1))}
					>
						<IconMinus size={18} aria-hidden="true" />
					</button>
					<output class="w-8 text-center text-base text-ink" aria-live="polite">
						{openEnded ? '∞' : count}
					</output>
					<button
						type="button"
						class="rounded-lg border border-line bg-white p-2.5 text-ink disabled:opacity-40"
						aria-label="More"
						disabled={openEnded || count >= 99}
						onclick={() => (count = Math.min(99, count + 1))}
					>
						<IconPlus size={18} aria-hidden="true" />
					</button>
				</div>
			</fieldset>
		</div>

		<label class="flex items-center gap-2 text-sm">
			<input
				type="checkbox"
				bind:checked={openEnded}
				class="size-4 accent-accent"
			/>
			As many as you like
		</label>

		<fieldset class="flex flex-col gap-2">
			<legend class="mb-1 text-xs text-soft">Links</legend>
			{#each links as _, i (i)}
				<div class="flex items-center gap-2">
					<input
						bind:value={links[i]}
						type="text"
						inputmode="url"
						autocomplete="off"
						placeholder="https://"
						aria-label={i === 0 ? 'Main link' : `Link ${i + 1}`}
						class="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2.5 text-base"
					/>
					{#if links.length > 1}
						<button
							type="button"
							class="-m-1 p-1 text-soft"
							aria-label="Remove this link"
							onclick={() => links.splice(i, 1)}
						>
							<IconX size={18} aria-hidden="true" />
						</button>
					{/if}
				</div>
			{/each}
			{#if links[links.length - 1]?.trim()}
				<button
					type="button"
					class="self-start text-sm text-accent"
					onclick={() => links.push('')}
				>
					+ Another link
				</button>
			{/if}
		</fieldset>

		{#if showNotes}
			<label class="flex flex-col gap-1 text-xs text-soft">
				Notes
				<textarea
					bind:value={notes}
					rows="3"
					placeholder="Size, colour, anything else"
					class="rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink"
				></textarea>
			</label>
		{:else}
			<button
				type="button"
				class="self-start text-sm text-accent"
				onclick={() => (showNotes = true)}
			>
				+ Add notes
			</button>
		{/if}

		{#if tooLong}
			<p class="text-sm text-warn" role="alert">
				That’s too long. Notes and links together can be up to {TEXT_LIMITS.item.description.toLocaleString(
					'en-US'
				)} characters.
			</p>
		{:else if error}
			<p class="text-sm text-warn" role="alert">{error}</p>
		{/if}

		<button
			type="submit"
			disabled={saving || tooLong}
			class="mt-1 rounded-xl bg-accent px-4 py-3 text-base font-semibold text-white disabled:opacity-60"
		>
			{submitLabel}
		</button>
	</form>
</dialog>
