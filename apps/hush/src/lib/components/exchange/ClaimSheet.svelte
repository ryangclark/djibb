<script>
	import IconMinus from '@tabler/icons-svelte/icons/minus';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import GiftsCue from '$lib/components/claims/GiftsCue.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import Note from '$lib/components/ui/Note.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { STAGE_LABEL } from '$lib/giving/stages.js';
	import { claimSheetCopy } from '$lib/claims/claimSheet.js';

	/**
	 * The claim bottom sheet (Hush ADR 0003, GH #90): the item, how many
	 * you're getting when it wants more than one ("1 of 2" so far), a note
	 * with the item's links as quick picks, and Claim. A taken item can
	 * still be claimed, with a warning: Hush never stops you recording
	 * something you already have.
	 *
	 * The note can't be changed later (a giver can't edit a claim's text),
	 * so the sheet says so, and says plainly who reads it: every giver on
	 * this list's Claims, in any Exchange that brings it, never its giftee.
	 *
	 * Once you've claimed it, the sheet says whether this claim adds to
	 * yours (`raises`: same note, same Exchange, item unchanged) or makes a
	 * separate one (a different note needs its own row).
	 *
	 * Not sure yet? "Save as a Maybe" (S9, with `onmaybe`) keeps it on your
	 * own Giving List instead: nobody else sees it and it marks nothing as
	 * taken. One that's already a Maybe says so.
	 *
	 * With the ✓ lock off (`locked`), none of that shows: the sheet reads
	 * the same for an item that's yours, a Maybe, or neither, and reminds
	 * you to check the lock before claiming again (`claimSheetCopy`).
	 *
	 * Opened by moving a Maybe on in the gift tracker (`stage`, GH #226), it
	 * says first that this claims it, which other givers can see.
	 *
	 * @type {{
	 *   item: import('$lib/claims/giverView.js').ItemState,
	 *   giftee: string,
	 *   onclaim: (claim: { count: number, note: string }) => Promise<string | null>,
	 *   raises?: (note: string) => boolean,
	 *   locked?: boolean,
	 *   maybe?: boolean,
	 *   stage?: import('$lib/giving/stages.js').Stage | null,
	 *   onmaybe?: () => Promise<string | null>,
	 *   onclose: () => void
	 * }}
	 */
	let {
		item,
		giftee,
		onclaim,
		raises = () => false,
		locked = false,
		maybe = false,
		stage = null,
		onmaybe,
		onclose
	} = $props();

	/** @type {Sheet | undefined} */
	let sheet = $state();

	// svelte-ignore state_referenced_locally
	const start = item;
	const want = start.want;
	// Only claimed rows cover a want-count (GH #112): a given one is past.
	const covered = start.claimed;
	const remaining = want === null ? 99 : Math.max(1, want - covered);
	/** How many you're getting already: claiming again adds to it (GH #208). */
	const yours = start.mine
		.filter((m) => m.status === 'claimed')
		.reduce((n, m) => n + m.count, 0);
	let count = $state(1);
	let note = $state('');
	/** @type {string | null} */
	let error = $state(null);
	let saving = $state(false);
	/** Will this claim raise yours, or be a separate one? */
	const addsToYours = $derived(yours > 0 && raises(note.trim()));
	const copy = $derived(
		claimSheetCopy({ locked, yours, addsToYours, taken: item.taken, maybe })
	);

	const links = $derived(item.row?.fields.links.filter(Boolean) ?? []);
	const meta = $derived(
		[
			item.row?.fields.price,
			want === null ? 'as many as they like' : want > 1 ? `×${want}` : ''
		]
			.filter(Boolean)
			.join(' · ')
	);

	/** @param {string} url */
	function linkLabel(url) {
		try {
			return new URL(url).hostname.replace(/^www\./, '');
		} catch {
			return url;
		}
	}

	/** @param {SubmitEvent} event */
	async function save(event) {
		event.preventDefault();
		saving = true;
		error = await onclaim({ count, note: note.trim() });
		saving = false;
		if (!error) sheet?.close();
	}

	async function saveMaybe() {
		if (!onmaybe) return;
		saving = true;
		error = await onmaybe();
		saving = false;
		if (!error) sheet?.close();
	}

	const stepper =
		'grid size-11 place-items-center rounded-full edge-bold bg-card text-ink disabled:opacity-40';
</script>

<Sheet bind:this={sheet} title="Claim it" {onclose} onsubmit={save} busy={saving}>
	<div>
		<p class="text-lg leading-snug font-bold break-words">{item.name}</p>
		{#if meta}
			<p class="text-[13.5px] font-medium text-soft">{meta}</p>
		{/if}
		{#if item.row?.fields.notes}
			<p class="mt-1 text-sm whitespace-pre-line text-soft">{item.row.fields.notes}</p>
		{/if}
	</div>

	{#if stage}
		<Note role="status">
			Marking it {STAGE_LABEL[stage]} claims it too. Other givers will see the
			claim; only you see the stage.
		</Note>
	{/if}
	{#if copy.status}
		<Note tone={copy.status.tone === 'warn' ? 'warn' : undefined} role="status">
			{copy.status.text}
		</Note>
	{/if}
	{#if copy.maybeNote}
		<Note role="status">It’s one of your Maybes.</Note>
	{/if}
	{#if copy.lockNote}
		<Note role="status">
			Your claims are hidden right now. If you might have claimed this already,
			close this and hold <GiftsCue /> to check.
		</Note>
	{/if}

	{#if want !== null && want > 1}
		<div class="flex items-center justify-between gap-3">
			<div>
				<p class="text-[13px] font-bold">How many you’re getting</p>
				<p class="text-sm font-medium text-soft">
					{covered} of {want} claimed so far
				</p>
			</div>
			<div class="flex items-center gap-1">
				<button
					type="button"
					class={stepper}
					aria-label="Fewer"
					disabled={count <= 1}
					onclick={() => (count = Math.max(1, count - 1))}
				>
					<IconMinus size={18} stroke={2.5} aria-hidden="true" />
				</button>
				<output class="w-8 text-center text-lg font-extrabold" aria-live="polite"
					>{count}</output
				>
				<button
					type="button"
					class={stepper}
					aria-label="More"
					disabled={count >= Math.max(remaining, 1) || count >= 99}
					onclick={() => (count = Math.min(99, count + 1))}
				>
					<IconPlus size={18} stroke={2.5} aria-hidden="true" />
				</button>
			</div>
		</div>
	{/if}

	<label class="flex flex-col gap-1 text-[13px] font-bold">
		Note (optional)
		<textarea
			bind:value={note}
			rows="2"
			maxlength={2000}
			placeholder="The blue one, from Target"
			class="field"
		></textarea>
		<span class="text-xs font-medium text-soft">
			Anyone else giving to {giftee}, here or in another exchange, can read
			it. {giftee} can’t. You can’t change it later.
		</span>
	</label>
	{#if links.length}
		<div class="flex flex-wrap gap-2" aria-label="Fill the note with a link">
			{#each links as url (url)}
				<button
					type="button"
					class="rounded-full edge-thin bg-card px-3 py-1 text-sm font-bold"
					onclick={() => (note = url)}>{linkLabel(url)}</button
				>
			{/each}
		</div>
	{/if}

	{#if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{/if}

	<Button type="submit" size="lg" wide class="mt-1" disabled={saving}>
		{copy.button}
	</Button>
	{#if onmaybe && copy.offerMaybe}
		<Button variant="outline" wide disabled={saving} onclick={saveMaybe}>
			Not sure yet? Save as a Maybe
		</Button>
		<p class="-mt-1 text-center text-xs font-medium text-soft">
			Only you can see your Maybes. It isn’t claimed until you claim it.
		</p>
	{/if}
</Sheet>
