<script>
	import { onDestroy } from 'svelte';
	import IconChevronRight from '@tabler/icons-svelte/icons/chevron-right';
	import TabHeader from '$lib/components/TabHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ClaimsLock from '$lib/components/claims/ClaimsLock.svelte';
	import LockedGift from './LockedGift.svelte';
	import StageDial from './StageDial.svelte';
	import Avatar from '$lib/components/ui/Avatar.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import FoldButton from '$lib/components/ui/FoldButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import SectionTitle from '$lib/components/ui/SectionTitle.svelte';
	import Toast from '$lib/components/ui/Toast.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { localStore, tokenStore } from '$lib/auth/browser.js';
	import { hushService } from '$lib/service/browser.js';
	import { findMyExchanges } from '$lib/exchange/browser.js';
	import { peopleCards } from '$lib/exchange/exchange.js';
	import { parseExchangeSettings } from '$lib/records/exchangeSettings.js';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { claimRows } from '$lib/claims/claims.js';
	import { givingView, totalLine } from '$lib/claims/giverView.js';
	import { givingSources } from '$lib/giving/givingSources.js';
	import { claimStages, givingRows } from '$lib/giving/givingList.js';
	import {
		givingListForWrite,
		openGivingList,
		setClaimStage
	} from '$lib/giving/browser.js';
	import { nextStage, STAGE_LABEL } from '$lib/giving/stages.js';
	import { wishlistRows } from '$lib/wishlist/items.js';

	/**
	 * Giving (Hush ADR 0005 GH #123, S9): everything you've claimed, for
	 * everyone, in every Exchange, grouped by person with a rough total; then
	 * your Maybes. All of it behind the ✓ lock, which starts off here and
	 * locks again when you leave the tab.
	 *
	 * It reconciles each of your Exchanges for the Claims it may read
	 * (`visible`), opens those and the lists they belong to, and reads your
	 * own Giving List; `givingSources` and `givingView` do the rest. A claim
	 * opens their list, where Unclaim lives. A Maybe's Claim opens the
	 * normal claim sheet there.
	 *
	 * Each claim has a stage dial (GH #226): a tap moves it on one stage,
	 * with Undo. Stages live on the giver's own Giving List and nobody else
	 * sees them. A Maybe's dial goes to its claim sheet, which asks first:
	 * past Planned it's a claim, and other givers see those.
	 *
	 * @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle
	 * @typedef {import('$lib/service/HushServiceClient.js').ExchangeView} ExchangeView
	 * @typedef {import('$lib/exchange/exchange.js').FoundExchange} FoundExchange
	 * @typedef {import('$lib/giving/stages.js').Stage} Stage
	 * @typedef {import('$lib/claims/giverView.js').GivingClaim} GivingClaim
	 */

	/** How long after every reconcile answers to wait on lists still loading. */
	const SETTLE_MS = 5_000;

	const subscriptions = getEntitySubscriptions();
	const accountId = tokenStore.read()?.accountId ?? null;
	claimsLock.send({ type: 'enter', scope: 'giving' });

	let exchanges = $state.raw(/** @type {FoundExchange[] | null} */ (null));
	let views = $state.raw(/** @type {Map<string, ExchangeView | null>} */ (new Map()));
	let failed = $state(false);
	let destroyed = false;

	async function load() {
		failed = false;
		if (!accountId) return;
		try {
			const found = await findMyExchanges(accountId);
			if (destroyed) return;
			exchanges = found;
			await Promise.all(
				found.map(async (e) => {
					/** @type {ExchangeView | null} */
					let view = null;
					try {
						view = await hushService.reconcile(e.id);
					} catch {
						// The service down, or no longer in it: nothing from this one.
					}
					if (!destroyed) views = new Map(views).set(e.id, view);
				})
			);
		} catch (err) {
			console.error('Could not load Giving', err);
			if (!destroyed) failed = true;
		}
	}
	load();

	let giving = $state.raw(/** @type {EntityHandle | null} */ (null));
	let givingFound = $state(false);
	if (accountId) {
		openGivingList(subscriptions, accountId)
			.then((h) => {
				if (destroyed) h?.release();
				else giving = h;
			})
			.catch(() => {})
			.finally(() => (givingFound = true));
	}

	// Every entity the tab reads: each Exchange (for names), and each list
	// and Claims(W) its answer hands over. Opened as they're needed and
	// shared with any other screen holding them.
	const wanted = $derived(
		JSON.stringify(
			[
				...(exchanges ?? []).map((e) => e.id),
				...[...views.values()].flatMap((v) =>
					Object.entries(v?.visible?.claims ?? {}).flatMap(([listId, c]) => [
						listId,
						c.claimsId
					])
				)
			]
				.filter((id, i, all) => all.indexOf(id) === i)
				.sort()
		)
	);
	/** @type {Map<string, EntityHandle>} */
	let held = new Map();
	let handles = $state.raw(/** @type {Map<string, EntityHandle>} */ (new Map()));
	$effect(() => {
		/** @type {string[]} */
		const ids = JSON.parse(wanted);
		/** @type {Map<string, EntityHandle>} */
		const next = new Map();
		for (const id of ids) next.set(id, held.get(id) ?? subscriptions.open(id));
		for (const [id, h] of held) if (!next.has(id)) h.release();
		held = next;
		handles = next;
	});
	onDestroy(() => {
		destroyed = true;
		for (const h of held.values()) h.release();
		giving?.release();
	});

	/** @param {string} id */
	const dataOf = (id) => {
		const h = handles.get(id);
		return h && h.data[id] ? h.data : null;
	};

	// Every reconcile has answered, plus a grace period for the lists they
	// name to load. After that a list that still hasn't (deleted, or
	// unreadable) no longer holds back the person's claims.
	const answered = $derived(
		exchanges !== null && exchanges.every((e) => views.has(e.id))
	);
	let settled = $state(false);
	$effect(() => {
		if (!answered) return;
		const timer = setTimeout(() => (settled = true), exchanges?.length ? SETTLE_MS : 0);
		return () => clearTimeout(timer);
	});

	const gathered = $derived.by(() => {
		const list = (exchanges ?? []).map((e) => {
			const settings = parseExchangeSettings(e.description);
			const data = dataOf(e.id);
			return {
				id: e.id,
				date: settings.date,
				timeZone: settings.timeZone,
				people: data
					? peopleCards(data, e.id, { mySlotId: views.get(e.id)?.mySlotId ?? null, slots: null })
					: [],
				view: data ? (views.get(e.id) ?? null) : null
			};
		});
		// Newest first, so each person is named as in their latest Exchange.
		list.sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : -1));
		return givingSources({
			exchanges: list,
			readList: (id) => {
				const data = dataOf(id);
				return data ? wishlistRows(data, id) : null;
			},
			readClaims: (id) => {
				const data = dataOf(id);
				return data ? claimRows(data, id) : null;
			},
			storage: localStore,
			accountId,
			settled
		});
	});

	const maybeRows = $derived(giving ? givingRows(giving.data, giving.entityId) : []);
	const savedStages = $derived(
		giving
			? claimStages(giving.data, giving.entityId)
			: /** @type {Map<string, Stage>} */ (new Map())
	);
	/** The saved stages are in, so a dial shows (and moves on from) the real one. */
	const stagesKnown = $derived(
		givingFound && (!giving || Boolean(giving.data[giving.entityId]))
	);
	/**
	 * Stages tapped but not written yet: the check that the Giving List is
	 * still private asks djibb first, and the dial shouldn't wait for it.
	 * `null`: cleared.
	 */
	let moving = $state.raw(/** @type {Map<string, Stage | null>} */ (new Map()));
	const stages = $derived.by(() => {
		const all = new Map(savedStages);
		for (const [id, stage] of moving) {
			if (stage) all.set(id, stage);
			else all.delete(id);
		}
		return all;
	});
	const tab = $derived(
		givingView({
			stages,
			sources: gathered.sources,
			maybes: maybeRows,
			dates: gathered.dates,
			timeZones: gathered.timeZones,
			now: new Date()
		})
	);
	const ready = $derived(answered);
	const empty = $derived(
		tab.people.length === 0 && tab.maybes.length === 0 && tab.given.length === 0
	);

	/** Gifts have shown since the tab opened: the gift box has had its look. */
	let looked = $state(false);
	$effect(() => {
		if (claimsLock.showing) looked = true;
	});

	let showGiven = $state(false);
	/** The Maybe whose row is open (its Remove showing). */
	let openMaybe = $state(/** @type {string | null} */ (null));

	let toast = $state(/** @type {{ key: number, message: string } | null} */ (null));
	/**
	 * `hidden`: what it says once the lock is off again (auto-off, a tap),
	 * so the toast never names a gift over the lock.
	 *
	 * @type {{ key: number, message: string, hidden: string, run: () => Promise<unknown> } | null}
	 */
	let undo = $state.raw(null);
	let toastKey = 0;
	$effect(() => {
		if (!toast) return;
		const timer = setTimeout(() => (toast = null), 4_000);
		return () => clearTimeout(timer);
	});

	/** @param {import('$lib/claims/giverView.js').GivingMaybe} m */
	async function removeMaybe(m) {
		if (!giving) return;
		const { mutate } = giving;
		try {
			await mutate.archiveListItem({ id: m.id });
		} catch (err) {
			console.error('Could not remove the Maybe', err);
			toast = { key: ++toastKey, message: 'Couldn’t remove that. Please try again.' };
			return;
		}
		openMaybe = null;
		toast = null;
		undo = {
			key: ++toastKey,
			message: `Removed “${m.name}” from your Maybes.`,
			hidden: 'Removed from your Maybes.',
			run: () => mutate.unarchiveListItem({ id: m.id })
		};
	}

	/** Stage writes run one at a time, so quick taps land in order. */
	let writing = Promise.resolve();
	let taps = 0;
	/** Each claim's latest tap. @type {Map<string, number>} */
	const latest = new Map();

	/**
	 * Set a claim's stage: on screen at once, then on my own Giving List,
	 * checked private to me just now (`givingListForWrite`).
	 *
	 * @param {GivingClaim} c
	 * @param {Stage | null} stage
	 */
	function setStage(c, stage) {
		if (!accountId) return Promise.resolve();
		const tap = ++taps;
		latest.set(c.id, tap);
		moving = new Map(moving).set(c.id, stage);
		// Its own hold on the List, so leaving the tab part-way still saves it.
		const hold = giving ? subscriptions.open(giving.entityId) : null;
		const write = writing.then(async () => {
			try {
				const h = await givingListForWrite(subscriptions, accountId, hold);
				const fresh = h !== hold;
				const kept = fresh && !destroyed;
				if (kept) {
					giving?.release();
					giving = h;
				}
				try {
					await setClaimStage(
						h,
						{
							claimId: c.id,
							name: c.name,
							forName: c.person,
							wishlistId: c.wishlistId,
							itemId: c.itemId,
							exchangeId: c.exchangeId,
							price: c.price
						},
						stage
					);
				} finally {
					if (fresh && !kept) h.release();
				}
			} finally {
				hold?.release();
				// Unless a later tap on it is still waiting its turn.
				if (latest.get(c.id) === tap) {
					const rest = new Map(moving);
					rest.delete(c.id);
					moving = rest;
				}
			}
		});
		writing = write.catch(() => {});
		return write;
	}

	/** @param {GivingClaim} c */
	async function moveOn(c) {
		const before = stages.get(c.id) ?? null;
		const stage = nextStage(c.stage);
		toast = null;
		const key = ++toastKey;
		undo = {
			key,
			message: `“${c.name}”: ${STAGE_LABEL[stage]}.`,
			hidden: 'Done.',
			run: () => setStage(c, before)
		};
		try {
			await setStage(c, stage);
		} catch (err) {
			console.error('Could not save the stage', err);
			if (undo?.key === key) undo = null;
			toast = {
				key: ++toastKey,
				message: 'Couldn’t save that. Check your connection and try again.'
			};
		}
	}

	async function undoLast() {
		const last = undo;
		undo = null;
		try {
			await last?.run();
		} catch (err) {
			console.error('Could not undo', err);
			toast = { key: ++toastKey, message: 'Couldn’t undo that. Please try again.' };
		}
	}

	/** @param {import('$lib/claims/giverView.js').GivingClaim} c */
	const claimMeta = (c) =>
		[
			c.price,
			c.count > 1 ? `×${c.count}` : '',
			c.removed ? 'Removed from their list' : '',
			c.note ? `“${c.note}”` : ''
		]
			.filter(Boolean)
			.join(' · ');

	/** @param {string} href @param {string} itemId @param {Stage} [stage] */
	const claimHref = (href, itemId, stage) =>
		`${href}?claim=${encodeURIComponent(itemId)}${stage ? `&stage=${stage}` : ''}`;
</script>

{#snippet dial(/** @type {GivingClaim} */ c)}
	<button
		type="button"
		class="grid size-11 flex-none place-items-center disabled:opacity-40"
		disabled={!stagesKnown}
		aria-label="{c.name}: {STAGE_LABEL[c.stage]}. Move to {STAGE_LABEL[nextStage(c.stage)]}"
		onclick={() => moveOn(c)}><StageDial stage={c.stage} /></button
	>
{/snippet}

<TabHeader title="Giving" colour="var(--color-mint)" />

<ClaimsLock />

{#if !claimsLock.showing}
	<LockedGift still={looked} />
{:else if failed}
	<EmptyState title="Can’t load what you’re giving">
		Check your connection, then
		<button type="button" class="font-bold text-ink underline" onclick={load}
			>try again</button
		>.
	</EmptyState>
{:else if empty && !(ready && settled)}
	<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
		Looking for your gifts…
	</p>
{:else if empty}
	<EmptyState title="Nothing here yet">
		Gifts you plan to give, for everyone in every exchange, collect here. Only
		you can see them.
	</EmptyState>
{:else}
	{#each tab.people as p (p.wishlistId)}
		<section aria-label="For {p.person}">
			<div class="mx-4 mt-4 mb-2 flex items-center gap-2.5">
				<Avatar name={p.person} />
				<div class="min-w-0 flex-1">
					<h2 class="truncate text-[17px] font-extrabold">{p.person}</h2>
					{#if totalLine(p.total)}
						<p class="text-[13.5px] font-medium text-soft">{totalLine(p.total)}</p>
					{/if}
				</div>
			</div>
			<ListCard label="Giving to {p.person}">
				{#each p.claims as c (c.id)}
					<li class="flex items-center pl-1.5">
						{@render dial(c)}
						{#if c.href}
							<a
								href={c.href}
								class="flex min-w-0 flex-1 items-center gap-2 py-2.5 pr-3 pl-1"
							>
								<span class="min-w-0 flex-1">
									<ListRowText name={c.name} meta={claimMeta(c)} />
								</span>
								<IconChevronRight size={18} stroke={2.5} class="flex-none" aria-hidden="true" />
							</a>
						{:else}
							<div class="min-w-0 flex-1 py-2.5 pr-3 pl-1">
								<ListRowText name={c.name} meta={claimMeta(c)} />
							</div>
						{/if}
					</li>
				{/each}
			</ListCard>
		</section>
	{/each}

	{#if tab.maybes.length}
		<SectionTitle title="Maybe" count={tab.maybes.length} />
		<ListCard label="Maybe">
			{#each tab.maybes as m (m.id)}
				<li>
					<div class="flex items-center pr-3 pl-1.5">
						{#if m.href && m.onList}
							<a
								class="grid size-11 flex-none place-items-center"
								href={claimHref(m.href, m.itemId, 'bought')}
								aria-label="{m.name}: a Maybe. Claim it and mark it Bought"
								><StageDial stage={null} /></a
							>
						{:else}
							<span class="grid size-11 flex-none place-items-center"
								><StageDial stage={null} /></span
							>
						{/if}
						<button
							type="button"
							class="min-w-0 flex-1 py-2.5 pr-2 pl-1 text-left"
							aria-expanded={openMaybe === m.id}
							onclick={() => (openMaybe = openMaybe === m.id ? null : m.id)}
						>
							<ListRowText
								name={m.name}
								meta={[
									m.person && `for ${m.person}`,
									m.price,
									m.onList === false ? 'Removed from their list' : ''
								]
									.filter(Boolean)
									.join(' · ')}
							/>
						</button>
						{#if m.href && m.onList}
							<Button
								variant="outline"
								size="sm"
								class="flex-none"
								href={claimHref(m.href, m.itemId)}
								aria-label="Claim {m.name}">Claim</Button
							>
						{/if}
					</div>
					{#if openMaybe === m.id}
						<div class="px-4 pb-3">
							<Button
								variant="outline"
								size="sm"
								tone="warn"
								aria-label="Remove {m.name} from your Maybes"
								onclick={() => removeMaybe(m)}>Not a Maybe any more</Button
							>
						</div>
					{/if}
				</li>
			{/each}
		</ListCard>
	{/if}

	{#if tab.given.length}
		<FoldButton
			label="Given · {tab.given.length}"
			open={showGiven}
			ontoggle={() => (showGiven = !showGiven)}
		/>
		{#if showGiven}
			<ListCard label="Given">
				{#each tab.given as c (c.id)}
					<li class="flex items-center pr-3 pl-1.5">
						{@render dial(c)}
						<div class="min-w-0 flex-1 py-2.5 pl-1">
							<ListRowText
								name={c.name}
								meta={[`for ${c.person}`, c.count > 1 ? `×${c.count}` : '']
									.filter(Boolean)
									.join(' · ')}
							/>
						</div>
					</li>
				{/each}
			</ListCard>
		{/if}
	{/if}
	<div class="h-20" aria-hidden="true"></div>
{/if}

<!-- The thumb zone: above the tab bar. -->
<div
	class="pointer-events-none fixed inset-x-0 above-tabbar z-10 mx-auto flex max-w-md flex-col items-center gap-3 px-3.5"
>
	{#if undo}
		{#key undo.key}
			<div class="max-w-full">
				<UndoToast
					message={claimsLock.showing ? undo.message : undo.hidden}
					onundo={undoLast}
					ondismiss={() => (undo = null)}
				/>
			</div>
		{/key}
	{:else if toast}
		{#key toast.key}
			<div class="max-w-full"><Toast message={toast.message} /></div>
		{/key}
	{/if}
</div>
