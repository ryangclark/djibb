<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import IconMinus from '@tabler/icons-svelte/icons/minus';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconX from '@tabler/icons-svelte/icons/x';
	import Button from '$lib/components/ui/Button.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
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

	/** @type {Sheet | undefined} */
	let sheet = $state();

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
		if (!error) sheet?.close();
	}

	const label = 'flex flex-col gap-1 text-[13px] font-bold';
	const stepper =
		'grid size-11 place-items-center rounded-full edge-bold bg-card text-ink disabled:opacity-40';
	const more = 'self-start text-sm font-bold underline underline-offset-2';
</script>

<!-- Closing mid-save would unmount the sheet and lose any error the save
     comes back with, so it stays open while saving. -->
<Sheet bind:this={sheet} {title} {onclose} onsubmit={save} busy={saving}>
	<label class={label}>
		Name
		<!-- svelte-ignore a11y_autofocus -->
		<input
			bind:value={name}
			required
			autofocus={!start}
			maxlength={TEXT_LIMITS.item.name}
			autocomplete="off"
			placeholder="Rain jacket, blue, size M"
			class="field"
		/>
	</label>

	<div class="flex gap-3">
		<label class="{label} min-w-0 flex-1">
			Price
			<input
				bind:value={price}
				autocomplete="off"
				placeholder="about $30"
				class="field min-w-0"
			/>
		</label>

		<fieldset class="flex flex-col gap-1 text-[13px] font-bold">
			<legend class="mb-1">How many</legend>
			<div class="flex items-center gap-1">
				<button
					type="button"
					class={stepper}
					aria-label="Fewer"
					disabled={openEnded || count <= 1}
					onclick={() => (count = Math.max(1, count - 1))}
				>
					<IconMinus size={18} stroke={2.5} aria-hidden="true" />
				</button>
				<output
					class="w-8 text-center text-lg font-extrabold"
					aria-live="polite"
				>
					{openEnded ? '∞' : count}
				</output>
				<button
					type="button"
					class={stepper}
					aria-label="More"
					disabled={openEnded || count >= 99}
					onclick={() => (count = Math.min(99, count + 1))}
				>
					<IconPlus size={18} stroke={2.5} aria-hidden="true" />
				</button>
			</div>
		</fieldset>
	</div>

	<label class="flex items-center gap-2 text-[15px] font-semibold">
		<input type="checkbox" bind:checked={openEnded} class="size-5 accent-ink" />
		As many as you like
	</label>

	<fieldset class="flex flex-col gap-2">
		<legend class="mb-1 text-[13px] font-bold">Links</legend>
		{#each links as _, i (i)}
			<div class="flex items-center gap-2">
				<input
					bind:value={links[i]}
					type="text"
					inputmode="url"
					autocomplete="off"
					placeholder="https://"
					aria-label={i === 0 ? 'Main link' : `Link ${i + 1}`}
					class="field min-w-0 flex-1"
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
			<button type="button" class={more} onclick={() => links.push('')}>
				+ Another link
			</button>
		{/if}
	</fieldset>

	{#if showNotes}
		<label class={label}>
			Notes
			<textarea
				bind:value={notes}
				rows="3"
				placeholder="Size, colour, anything else"
				class="field"
			></textarea>
		</label>
	{:else}
		<button type="button" class={more} onclick={() => (showNotes = true)}>
			+ Add notes
		</button>
	{/if}

	{#if tooLong}
		<p class="text-sm font-semibold text-warn" role="alert">
			That’s too long. Notes and links together can be up to {TEXT_LIMITS.item.description.toLocaleString(
				'en-US'
			)} characters.
		</p>
	{:else if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{/if}

	<Button type="submit" size="lg" wide class="mt-1" disabled={saving || tooLong}>
		{submitLabel}
	</Button>
</Sheet>
