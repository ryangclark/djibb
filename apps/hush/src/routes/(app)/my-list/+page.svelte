<script>
	import { onDestroy } from 'svelte';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import { newId } from '@djibb/protocol/id';
	import { TextTooLongError } from '@djibb/protocol/errors';
	import TabHeader from '$lib/components/TabHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ItemRow from '$lib/components/mylist/ItemRow.svelte';
	import ItemSheet from '$lib/components/mylist/ItemSheet.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import FoldButton from '$lib/components/ui/FoldButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import Note from '$lib/components/ui/Note.svelte';
	import { FILED_WISHLIST } from '$lib/exchange/exchange.js';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { tokenStore, localStore } from '$lib/auth/browser.js';
	import { findMyWishlist } from '$lib/wishlist/browser.js';
	import {
		rememberWishlist,
		WISHLIST_KIND,
		WISHLIST_NAME
	} from '$lib/wishlist/findWishlist.js';
	import {
		wishlistRows,
		newWishlistItem,
		itemChanges,
		editConflict,
		copiedItems
	} from '$lib/wishlist/items.js';
	import { hasHushMarker, withHushMarker } from '$lib/records/hushMarker.js';
	import { markReceived } from '$lib/records/wantCount.js';

	/**
	 * My List: the signed-in person's Wishlist (Hush ADR 0001, ADR 0004,
	 * GH #131). Found by its `Hush: wishlist` marker in their own catalog, or
	 * made on first visit.
	 *
	 * @typedef {import('$lib/wishlist/items.js').Row} Row
	 * @typedef {import('$lib/wishlist/items.js').Draft} Draft
	 * @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle
	 */

	const WISHLIST_NOTE = 'Kept by Hush (hush.gifts). Edit it there or here.';

	const subscriptions = getEntitySubscriptions();
	const accountId = tokenStore.read()?.accountId ?? null;

	let handle = $state.raw(/** @type {EntityHandle | null} */ (null));
	let failed = $state(false);
	let destroyed = false;
	/** Found by name, not marker: re-mark it once it has loaded. */
	let adopting = false;
	/** Filed in a djibb.com Workspace: it can't be shared to an Exchange (GH #204). */
	let filed = $state(false);

	/** Make `opened`'s List the Wishlist: unfiled and marked. @param {EntityHandle} opened */
	function create(opened) {
		return opened.mutate.initList({
			listId: opened.entityId,
			workspaceId: null,
			name: WISHLIST_NAME,
			description: withHushMarker(WISHLIST_NOTE, WISHLIST_KIND)
		});
	}

	async function load() {
		failed = false;
		handle?.release();
		handle = null;
		if (!accountId) return;
		try {
			const found = await findMyWishlist(accountId);
			if (destroyed) return;
			if (found) {
				adopting = found.adopt;
				filed = Boolean(found.filed);
				const opened = subscriptions.open(found.id);
				handle = opened;
				// A reload can cut the first visit off after it remembered the id
				// but before its `initList` was saved or sent, so nothing would
				// ever arrive here (GH #203). Send it again for the same id:
				// djibb ignores it if the first one landed after all.
				if (found.unsent && (await opened.isEmpty()) && !destroyed) {
					await create(opened);
				}
				// Nothing here, and djibb couldn't be asked: offer another try.
				// If the List arrives by itself meanwhile, it shows instead.
				if (found.unchecked && (await opened.isEmpty()) && !destroyed) {
					failed = true;
				}
				return;
			}
			const listId = newId('list');
			rememberWishlist(localStore, accountId, listId);
			const opened = subscriptions.open(listId);
			handle = opened;
			await create(opened);
		} catch (err) {
			if (destroyed) return;
			console.error('Could not open My List', err);
			failed = true;
		}
	}

	let confirmingStart = $state(false);
	let starting = $state(false);
	/** @type {string | null} */
	let startError = $state(null);

	/**
	 * A way forward from a Wishlist filed in a djibb.com Workspace (GH #204):
	 * a fresh, unfiled, marked Wishlist with copies of its items. The old
	 * list is left on djibb.com untouched (still marked), and the finder
	 * prefers an unfiled marked Wishlist, so this one is My List from now on,
	 * on every device.
	 */
	async function startFresh() {
		if (!accountId || !handle) return;
		starting = true;
		startError = null;
		const copies = rows;
		try {
			const listId = newId('list');
			const opened = subscriptions.open(listId);
			await create(opened);
			for (const item of copiedItems(copies, {
				listId,
				makeId: () => newId('item'),
				now: new Date()
			})) {
				await opened.mutate.createListItem({ item });
			}
			rememberWishlist(localStore, accountId, listId);
			handle.release();
			handle = opened;
			filed = false;
			confirmingStart = false;
		} catch (err) {
			console.error('Could not start a new Wishlist', err);
			startError = 'Couldn’t start it. Check your connection and try again.';
		} finally {
			starting = false;
		}
	}

	load();
	onDestroy(() => {
		destroyed = true;
		handle?.release();
	});

	const listId = $derived(handle?.entityId ?? null);
	const loaded = $derived(Boolean(handle && listId && handle.data[listId]));
	const rows = $derived(
		handle && listId ? wishlistRows(handle.data, listId) : []
	);
	$effect(() => {
		if (!loaded || !adopting || !handle || !listId) return;
		adopting = false;
		const root = /** @type {{ description?: string }} */ (handle.data[listId]);
		const description = root.description ?? '';
		if (hasHushMarker(description, WISHLIST_KIND)) return;
		void handle.mutate.setDescription({
			listId,
			description: withHushMarker(description, WISHLIST_KIND),
			expected: { description }
		});
	});

	const wanted = $derived(rows.filter((r) => !r.received));
	const received = $derived(rows.filter((r) => r.received));
	let showReceived = $state(false);

	// An edit keeps the row as it was when the sheet opened: saving diffs
	// the draft against that, never against the live row, so a change made
	// elsewhere meanwhile isn't silently reverted.
	let sheet = $state.raw(
		/** @type {{ mode: 'add' } | { mode: 'edit', opened: Row } | null} */ (null)
	);

	let toast = $state(
		/** @type {{ key: number, message: string, undo: () => void } | null} */ (
			null
		)
	);
	let toastKey = 0;
	/** @param {string} message @param {() => void} undo */
	function showToast(message, undo) {
		toast = { key: ++toastKey, message, undo };
	}

	/** @param {unknown} err */
	function saveError(err) {
		if (err instanceof TextTooLongError) {
			return `That’s too long: ${err.length.toLocaleString('en-US')} characters, and the most is ${err.limit.toLocaleString('en-US')}.`;
		}
		console.error('Could not save the item', err);
		return 'Couldn’t save that. Please try again.';
	}

	/** @param {Draft} draft */
	async function add(draft) {
		if (!handle || !listId) return 'Your list isn’t open yet.';
		try {
			await handle.mutate.createListItem({
				item: newWishlistItem({
					id: newId('item'),
					listId,
					...draft,
					now: new Date()
				})
			});
			return null;
		} catch (err) {
			return saveError(err);
		}
	}

	/** @param {Row} opened @param {Draft} draft */
	async function edit(opened, draft) {
		if (!handle) return 'Your list isn’t open yet.';
		const changes = itemChanges(opened, draft);
		if (!changes) return null;
		const live = rows.find((r) => r.id === opened.id) ?? null;
		if (editConflict(live, changes)) {
			return live
				? 'This item was changed somewhere else while you were editing. Close it and open it again to see the latest.'
				: 'This item was removed somewhere else while you were editing.';
		}
		try {
			// One guarded mutation, so the name, notes and count land together
			// and only over what this sheet saw.
			await handle.mutate.setItemFields({
				id: opened.id,
				fields: changes.fields,
				expected: changes.expected
			});
			return null;
		} catch (err) {
			return saveError(err);
		}
	}

	/** @param {Row} row @param {boolean} isReceived */
	function setReceived(row, isReceived) {
		if (!handle) return;
		const { mutate } = handle;
		const before = row.quantity;
		const after = markReceived(before, isReceived);
		void mutate.setItemQuantity({ itemId: row.id, quantity: after });
		showToast(
			isReceived
				? `Marked “${row.name}” received.`
				: `“${row.name}” is back on your list.`,
			// Guarded: once the count or mark has moved on, Undo does nothing.
			() =>
				mutate.setItemQuantity({
					itemId: row.id,
					quantity: before,
					expected: { quantity: after }
				})
		);
	}

	/** @param {Row} row */
	function remove(row) {
		if (!handle) return;
		const { mutate } = handle;
		void mutate.archiveListItem({ id: row.id });
		showToast(`Removed “${row.name}”.`, () =>
			mutate.unarchiveListItem({ id: row.id })
		);
	}
</script>

<TabHeader title="My List" colour="var(--color-coral)" />

{#if filed}
	<div class="mx-4 mt-3.5">
		<Note role="status">{FILED_WISHLIST}</Note>
	</div>
{/if}

{#snippet itemRow(/** @type {Row} */ row)}
	<ItemRow
		{row}
		onopen={() => (sheet = { mode: 'edit', opened: row })}
		onreceived={(r) => setReceived(row, r)}
		onremove={() => remove(row)}
	/>
{/snippet}

{#if failed && !loaded}
	<EmptyState title="Can’t open your list">
		Check your connection, then
		<button type="button" class="font-bold text-ink underline" onclick={load}
			>try again</button
		>.
	</EmptyState>
{:else if !loaded}
	<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
		Opening your list…
	</p>
{:else if rows.length === 0}
	<EmptyState title="Your list is empty">
		Add the things you’d like. You keep one list all year round.
	</EmptyState>
{:else}
	<div class="mt-3.5">
		{#if wanted.length}
			<ListCard label="My List">
				{#each wanted as row (row.id)}
					{@render itemRow(row)}
				{/each}
			</ListCard>
		{/if}
	</div>
	{#if received.length}
		<FoldButton
			label="Received · {received.length}"
			open={showReceived}
			ontoggle={() => (showReceived = !showReceived)}
		/>
		{#if showReceived}
			<ListCard label="Received">
				{#each received as row (row.id)}
					{@render itemRow(row)}
				{/each}
			</ListCard>
		{/if}
	{/if}
	<!-- Room to scroll the last row clear of the Add button. -->
	<div class="h-20" aria-hidden="true"></div>
{/if}

<!-- The thumb zone: above the tab bar, Undo over Add. -->
<div
	class="pointer-events-none fixed inset-x-0 above-tabbar z-10 mx-auto flex max-w-md flex-col items-center gap-3 px-3.5"
>
	{#if toast}
		{#key toast.key}
			<div class="max-w-full">
				<UndoToast
					message={toast.message}
					onundo={() => {
						toast?.undo();
						toast = null;
					}}
					ondismiss={() => (toast = null)}
				/>
			</div>
		{/key}
	{/if}
	{#if loaded && filed}
		<Button
			wide
			class="pointer-events-auto"
			onclick={() => {
				startError = null;
				confirmingStart = true;
			}}
		>
			Start a new Hush Wishlist
		</Button>
	{/if}
	{#if loaded}
		<Button
			wide
			variant={filed ? 'outline' : 'primary'}
			class="pointer-events-auto"
			onclick={() => (sheet = { mode: 'add' })}
		>
			<IconPlus size={20} stroke={2.5} aria-hidden="true" />
			Add an item
		</Button>
	{/if}
</div>

{#if confirmingStart}
	<Sheet
		title="Start a new Hush Wishlist?"
		busy={starting}
		onclose={() => (confirmingStart = false)}
	>
		<p class="text-[15px] font-medium">
			Hush will make a new Wishlist that isn’t in a workspace, and copy your
			{rows.length === 1 ? '1 item' : `${rows.length} items`} into it. You can
			share it in your exchanges. Your old list stays on djibb.com as it is.
		</p>
		{#if startError}
			<p class="text-sm font-semibold text-warn" role="alert">{startError}</p>
		{/if}
		<Button size="lg" wide disabled={starting} onclick={startFresh}>
			{starting ? 'Starting…' : 'Start it'}
		</Button>
		<Button
			variant="outline"
			wide
			disabled={starting}
			onclick={() => (confirmingStart = false)}>Not now</Button
		>
	</Sheet>
{/if}

{#if sheet?.mode === 'add'}
	<ItemSheet
		initial={null}
		title="Add an item"
		submitLabel="Add"
		onsave={add}
		onclose={() => (sheet = null)}
	/>
{:else if sheet?.mode === 'edit'}
	{@const opened = sheet.opened}
	{#key opened.id}
		<ItemSheet
			initial={{
				name: opened.name,
				fields: opened.fields,
				want: opened.want
			}}
			title="Edit item"
			submitLabel="Save"
			onsave={(draft) => edit(opened, draft)}
			onclose={() => (sheet = null)}
		/>
	{/key}
{/if}
