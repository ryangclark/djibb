<script>
	import { onDestroy } from 'svelte';
	import { newId } from '@djibb/protocol/id';
	import { TextTooLongError } from '@djibb/protocol/errors';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import Avatar from '$lib/components/ui/Avatar.svelte';
	import FoldButton from '$lib/components/ui/FoldButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import ScreenHeader from '$lib/components/ui/ScreenHeader.svelte';
	import SectionTitle from '$lib/components/ui/SectionTitle.svelte';
	import Toast from '$lib/components/ui/Toast.svelte';
	import { personColour } from '$lib/exchange/personColour.js';
	import ClaimSheet from '$lib/components/exchange/ClaimSheet.svelte';
	import TheirItemRow from '$lib/components/exchange/TheirItemRow.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { localStore, tokenStore } from '$lib/auth/browser.js';
	import { hushService } from '$lib/service/browser.js';
	import {
		CLAIMS_OFF_WORKSPACE,
		personOf,
		refusalMessage
	} from '$lib/exchange/exchange.js';
	import Button from '$lib/components/ui/Button.svelte';
	import Note from '$lib/components/ui/Note.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { wishlistRows } from '$lib/wishlist/items.js';
	import { giverView } from '$lib/claims/giverView.js';
	import {
		claimRows,
		claimsSectionOf,
		mineOf,
		newClaimItem,
		rememberClaim,
		signWhenLanded,
		snapshotOf
	} from '$lib/claims/claims.js';
	import {
		exchangeTitle,
		parseExchangeSettings
	} from '$lib/records/exchangeSettings.js';

	/**
	 * A giver's view of one person's shared list (GH #94): the Exchange and
	 * the person in the header, then "Their list" with what's still wanted
	 * first and a folded "Taken (N)" section.
	 *
	 * The list is read through ordinary djibb sharing: the Hush service has
	 * made this person a `viewer` on it (S5, GH #133). The page reconciles
	 * first, so a grant that hasn't happened yet happens before the read.
	 *
	 * Claims (S6, Hush ADR 0003): the reconcile also hands over the Claims
	 * entity for this list, Claims(W), where the caller is a narrowed
	 * `checker`. Its rows say what's taken (`giverView`), and a claim is one
	 * new row there. The service never hands anyone the Claims of a list
	 * they brought, so on your own list there is nothing to open: no Claim
	 * buttons, and no claims read or shown.
	 *
	 * S7: which claims are yours, and whose name a claim shows, come from
	 * the same reconcile answer (`visible.mine`, `visible.signed`). A named
	 * claim is signed by the service just after it lands.
	 *
	 * @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle
	 * @typedef {import('$lib/claims/giverView.js').ItemState} ItemState
	 */

	/** @type {{ suffix: string, slot: string }} */
	let { suffix, slot } = $props();

	const subscriptions = getEntitySubscriptions();
	const accountId = tokenStore.read()?.accountId ?? null;
	// svelte-ignore state_referenced_locally
	const exchangeId = `l/${suffix}`;
	// svelte-ignore state_referenced_locally
	const slotId = `i/${slot}`;
	const exchange = subscriptions.open(exchangeId);
	onDestroy(() => exchange.release());

	/** How long to wait on djibb before saying it isn't coming. */
	const PATIENCE_MS = 10_000;

	let ready = $state(false);
	let view = $state.raw(
		/** @type {import('$lib/service/HushServiceClient.js').ExchangeView | null} */ (
			null
		)
	);
	hushService
		.reconcile(exchangeId)
		.then((v) => (view = v))
		.catch(() => {})
		.finally(() => (ready = true));

	// The Exchange itself never arriving (gone, or no longer shared).
	let exchangeSlow = $state(false);
	const exchangeTimer = setTimeout(() => (exchangeSlow = true), PATIENCE_MS);
	onDestroy(() => clearTimeout(exchangeTimer));

	// Their list: the wait starts once the reconcile is done and it opens.
	let slow = $state(false);
	$effect(() => {
		if (!ready) return;
		const timer = setTimeout(() => (slow = true), PATIENCE_MS);
		return () => clearTimeout(timer);
	});

	const root = $derived(
		/** @type {{ name?: string, description?: string } | undefined} */ (
			exchange.data[exchangeId]
		)
	);
	const settings = $derived(
		root ? parseExchangeSettings(root.description) : null
	);
	const title = $derived(
		root && settings ? exchangeTitle(root.name ?? '', settings) : ''
	);
	const person = $derived(root ? personOf(exchange.data, slotId) : null);
	const theirListId = $derived(person?.listId ?? null);

	let list = $state.raw(/** @type {EntityHandle | null} */ (null));
	$effect(() => {
		const id = theirListId;
		if (!ready || !id) return;
		const opened = subscriptions.open(id);
		list = opened;
		return () => {
			opened.release();
			if (list === opened) list = null;
		};
	});

	// Claims(W) for this list, if the service handed it over.
	const visibleClaims = $derived(
		theirListId ? (view?.visible?.claims[theirListId] ?? null) : null
	);
	let claims = $state.raw(/** @type {EntityHandle | null} */ (null));
	$effect(() => {
		const id = visibleClaims?.claimsId;
		if (!id) return;
		const opened = subscriptions.open(id);
		claims = opened;
		return () => {
			opened.release();
			if (claims === opened) claims = null;
		};
	});

	const loaded = $derived(
		Boolean(list && theirListId && list.data[theirListId])
	);
	const rows = $derived(
		list && theirListId && loaded ? wishlistRows(list.data, theirListId) : []
	);
	const claimsId = $derived(claims?.entityId ?? null);
	const section = $derived(
		claims && claimsId ? claimsSectionOf(claims.data, claimsId) : null
	);
	const claimData = $derived(
		claims && claimsId ? claimRows(claims.data, claimsId) : []
	);
	// Which claims are mine (S7): the service's answer, from Claims(W)'s
	// audit log and told only to me, for every row that log knows; my
	// device's claims for rows still on their way to djibb. Without an
	// answer (the service down), this device's cache stands in.
	let session = $state.raw(/** @type {Set<string>} */ (new Set()));
	const answer = $derived.by(() => {
		const answered = claimsId ? view?.visible?.mine?.[claimsId] : undefined;
		if (!claimsId || !answered) return undefined;
		return { mine: answered, known: view?.visible?.known?.[claimsId] ?? [] };
	});
	const mine = $derived(mineOf(answer, localStore, accountId, session));
	// Names on claims (S7): only the ones the service vouched for, as the
	// name everyone here knows the signer by. Never a row's own `Signed:`.
	const named = $derived(
		Object.fromEntries(
			Object.entries(
				(claimsId ? view?.visible?.signed?.[claimsId] : undefined) ?? {}
			).flatMap(([row, slot]) => {
				const name = personOf(exchange.data, slot)?.name;
				return name ? [[row, name]] : [];
			})
		)
	);
	const states = $derived(
		/** @type {(ItemState & { row: import('$lib/wishlist/items.js').Row })[]} */ (
			giverView(
				rows,
				claimData,
				{
					id: exchangeId,
					dates: { [exchangeId]: settings?.date ?? null },
					named
				},
				new Date(),
				mine
			).filter((s) => s.row)
		)
	);

	// A claim of mine reads 0: someone else zeroed it (there's no Unclaim
	// until S8). Ask for a reconcile once, which restores it from the audit
	// log (S7), so the others see it right again too.
	let repairAsked = false;
	$effect(() => {
		if (repairAsked || !states.some((s) => s.mine.some((m) => m.zeroed))) return;
		repairAsked = true;
		hushService
			.reconcile(exchangeId)
			.then((v) => (view = v))
			.catch(() => {});
	});
	const wanted = $derived(states.filter((s) => !s.taken));
	const taken = $derived(states.filter((s) => s.taken));
	let showTaken = $state(false);

	/** Can this giver claim here at all: Claims(W) handed over and synced. */
	const canClaim = $derived(Boolean(visibleClaims && section));

	/** @param {ItemState} s */
	const claimable = (s) =>
		canClaim && !s.mine.some((m) => m.status === 'claimed');

	// Owners and admins of a list are kept out of its claims unless they ask
	// (GH #204): a parent helping choose for a child's list, say. Never on
	// your own card: what's claimed for you stays hidden from you.
	const myRole = $derived(
		list && theirListId && accountId
			? (/** @type {any} */ (list.data[theirListId])?.authorization_rules
					?.authorized_accounts?.[accountId]?.role ?? null)
			: null
	);
	const keeper = $derived(myRole === 'owner' || myRole === 'admin');
	const ownCard = $derived(view?.mySlotId === slotId);
	const seesClaims = $derived(
		Boolean(theirListId && view?.seesClaims?.includes(theirListId))
	);
	/** Claims are off for this list, and why (filed in a Workspace). */
	const claimsOff = $derived(
		theirListId ? (view?.claimsOff?.[theirListId] ?? null) : null
	);
	/** The caller is this list's giftee, here or in another Exchange. */
	const giftee = $derived(
		Boolean(theirListId && view?.giftOf?.includes(theirListId))
	);
	const offerClaims = $derived(
		Boolean(view) &&
			keeper &&
			!ownCard &&
			!giftee &&
			!claimsOff &&
			!seesClaims &&
			!visibleClaims
	);

	let confirmingSee = $state(false);
	let seeBusy = $state(false);
	/** @type {string | null} */
	let seeError = $state(null);

	/** @param {boolean} on */
	async function setSeesClaims(on) {
		if (!theirListId) return;
		seeBusy = true;
		seeError = null;
		try {
			await hushService.seeClaims(exchangeId, theirListId, on);
			view = await hushService.reconcile(exchangeId);
			confirmingSee = false;
			toast = {
				key: ++toastKey,
				message: on ? 'You can see what’s claimed now.' : 'Claims are hidden from you again.'
			};
		} catch (err) {
			const e = /** @type {any} */ (err);
			seeError = refusalMessage(e?.reason ?? null, e?.detail ?? {});
		} finally {
			seeBusy = false;
		}
	}

	let claiming = $state.raw(/** @type {ItemState | null} */ (null));

	let toast = $state(/** @type {{ key: number, message: string } | null} */ (null));
	let toastKey = 0;
	$effect(() => {
		if (!toast) return;
		const timer = setTimeout(() => (toast = null), 4_000);
		return () => clearTimeout(timer);
	});

	/**
	 * Claim an item: one new row in Claims(W). It lands optimistically, so
	 * the item moves to Taken at once; djibb applies it on sync.
	 *
	 * @param {ItemState} item
	 * @param {{ count: number, note: string }} input
	 * @returns {Promise<string | null>}
	 */
	async function claim(item, { count, note }) {
		if (!claims || !section || !visibleClaims || !item.row || !settings) {
			return 'This list isn’t ready for claims yet. Try again in a moment.';
		}
		const id = newId('item');
		try {
			await claims.mutate.createListItem({
				item: newClaimItem({
					id,
					sectionId: section,
					wishlistId: visibleClaims.wishlistId,
					itemId: item.id,
					count,
					note,
					exchangeId,
					sign: settings.signing,
					snapshot: snapshotOf(item.row),
					now: new Date()
				})
			});
		} catch (err) {
			if (err instanceof TextTooLongError) return 'That note is too long.';
			console.error('Could not claim the item', err);
			return 'Couldn’t claim that. Please try again.';
		}
		session = new Set([...session, id]);
		if (accountId) rememberClaim(localStore, accountId, id);
		// A named claim (`Sign: now`, GH #114): the service signs it once it
		// reaches djibb. Never awaited: the claim is already made, and if
		// the service is down it stays anonymous until the next reconcile.
		if (settings.signing === 'now') {
			const wishlistId = visibleClaims.wishlistId;
			void signWhenLanded(() => hushService.signClaim(wishlistId, id));
		}
		toast = { key: ++toastKey, message: `Claimed “${item.name}”.` };
		return null;
	}
</script>

<!-- Their colour, as on their card (look E, GH #200). The Exchange's
     name sits over theirs, as before it sat under. -->
<ScreenHeader
	title={person?.name || 'Their list'}
	over={title || undefined}
	colour={person ? personColour(slotId) : undefined}
	back={{ href: `/exchanges/${suffix}`, label: 'Back to the exchange' }}
>
	{#snippet trailing()}
		{#if person?.name}<Avatar name={person.name} shape="tilted" />{/if}
	{/snippet}
</ScreenHeader>

{#snippet itemRow(/** @type {ItemState & { row: import('$lib/wishlist/items.js').Row }} */ s)}
	<TheirItemRow
		item={s}
		onclaim={claimable(s) ? () => (claiming = s) : undefined}
	/>
{/snippet}

{#if !root}
	{#if exchangeSlow}
		<EmptyState title="Can’t open this exchange">
			It may have been deleted, or you’re no longer part of it. Check your
			connection, then try again.
		</EmptyState>
	{:else}
		<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
			Opening…
		</p>
	{/if}
{:else if !person}
	<EmptyState title="Not in this exchange">
		This person isn’t in the exchange any more.
	</EmptyState>
{:else if !theirListId}
	<EmptyState title="No list yet">
		{person.name} hasn’t shared a list here yet.
	</EmptyState>
{:else if !loaded}
	{#if slow}
		<EmptyState title="Can’t open their list">
			{person.name}’s list isn’t open to you yet. Try again in a moment.
		</EmptyState>
	{:else}
		<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
			Opening {person.name}’s list…
		</p>
	{/if}
{:else}
	{#if claimsOff === 'workspace'}
		<div class="mx-4 mt-3.5">
			<Note role="status">
				<p class="font-bold">Claims are off for this list.</p>
				<p>{CLAIMS_OFF_WORKSPACE}</p>
			</Note>
		</div>
	{:else if offerClaims}
		<div class="mx-4 mt-3.5">
			<Note>
				<p>
					This is a list you look after. What others have claimed is hidden
					from you, so nothing gets spoiled. If you’re helping choose gifts for
					it, you can see the claims.
				</p>
				<Button
					variant="outline"
					size="sm"
					class="mt-2"
					onclick={() => {
						seeError = null;
						confirmingSee = true;
					}}>See what’s claimed</Button
				>
			</Note>
		</div>
	{:else if seesClaims && !ownCard}
		<div class="mx-4 mt-3.5 flex items-center justify-between gap-3 text-sm font-medium text-soft">
			<span>You can see what’s claimed on this list.</span>
			<Button
				variant="outline"
				size="sm"
				class="flex-none"
				disabled={seeBusy}
				onclick={() => setSeesClaims(false)}>Stop seeing claims</Button
			>
		</div>
		{#if seeError}
			<p class="mx-4 mt-2 text-sm font-semibold text-warn" role="alert">{seeError}</p>
		{/if}
	{/if}
	<SectionTitle title="Their list" count={rows.length} />
	{#if rows.length === 0}
		<EmptyState title="Nothing on it yet">
			{person.name} hasn’t added anything yet.
		</EmptyState>
	{:else}
		{#if wanted.length}
			<ListCard label="Their list">
				{#each wanted as s (s.id)}
					{@render itemRow(s)}
				{/each}
			</ListCard>
		{/if}
		{#if taken.length}
			<FoldButton
				label="Taken ({taken.length})"
				open={showTaken}
				ontoggle={() => (showTaken = !showTaken)}
			/>
			{#if showTaken}
				<ListCard label="Taken">
					{#each taken as s (s.id)}
						{@render itemRow(s)}
					{/each}
				</ListCard>
			{/if}
		{/if}
	{/if}
	<div class="h-20" aria-hidden="true"></div>
{/if}

<!-- The thumb zone: above the tab bar. -->
<div
	class="pointer-events-none fixed inset-x-0 above-tabbar z-10 mx-auto flex max-w-md flex-col items-center gap-3 px-3.5"
>
	{#if toast}
		{#key toast.key}
			<div class="max-w-full"><Toast message={toast.message} /></div>
		{/key}
	{/if}
</div>

{#if confirmingSee}
	<Sheet
		title="See what’s claimed?"
		busy={seeBusy}
		onclose={() => (confirmingSee = false)}
	>
		<p class="text-[15px] font-medium">
			You’ll see what everyone giving to {person?.name || 'them'} has claimed
			from this list, and their notes. You can hide it again any time.
		</p>
		{#if seeError}
			<p class="text-sm font-semibold text-warn" role="alert">{seeError}</p>
		{/if}
		<Button size="lg" wide disabled={seeBusy} onclick={() => setSeesClaims(true)}>
			Yes, show me
		</Button>
		<Button
			variant="outline"
			wide
			disabled={seeBusy}
			onclick={() => (confirmingSee = false)}>Not now</Button
		>
	</Sheet>
{/if}

{#if claiming}
	{@const item = claiming}
	{#key item.id}
		<ClaimSheet
			{item}
			giftee={person?.name || 'them'}
			onclaim={(input) => claim(item, input)}
			onclose={() => (claiming = null)}
		/>
	{/key}
{/if}
