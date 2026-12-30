<script>
	import { onDestroy, untrack } from 'svelte';
	import { newId } from '@djibb/protocol/id';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ClaimsLock from '$lib/components/claims/ClaimsLock.svelte';
	import AddGiftSheet from './AddGiftSheet.svelte';
	import DialButton from './DialButton.svelte';
	import GiftSheet from './GiftSheet.svelte';
	import GivingBoard from './GivingBoard.svelte';
	import GivingGrid from './GivingGrid.svelte';
	import GivingTopRow from './GivingTopRow.svelte';
	import LockedGift from './LockedGift.svelte';
	import NewPersonSheet from './NewPersonSheet.svelte';
	import ReorderSheet from './ReorderSheet.svelte';
	import StageKey from './StageKey.svelte';
	import Button from '$lib/components/ui/Button.svelte';
	import FoldButton from '$lib/components/ui/FoldButton.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import ListRowText from '$lib/components/ui/ListRowText.svelte';
	import Toast from '$lib/components/ui/Toast.svelte';
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { localStore, tokenStore } from '$lib/auth/browser.js';
	import { hushService } from '$lib/service/browser.js';
	import { findMyExchanges } from '$lib/exchange/browser.js';
	import { upcoming } from '$lib/exchange/countdown.js';
	import { peopleCards } from '$lib/exchange/exchange.js';
	import { parseExchangeSettings } from '$lib/records/exchangeSettings.js';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { claimRows } from '$lib/claims/claims.js';
	import { givingView } from '$lib/claims/giverView.js';
	import { exchangeFor, giftLabel, trackerGrid } from '$lib/giving/grid.js';
	import { gridPrefs } from '$lib/giving/gridPrefs.svelte.js';
	import { givingSources } from '$lib/giving/givingSources.js';
	import {
		claimStages,
		givingRows,
		newOffListGift,
		newPersonRow,
		offListGifts,
		trackerPeople
	} from '$lib/giving/givingList.js';
	import {
		claimStageWrite,
		giftStageWrite,
		newRowWrite,
		orderWrite,
		removeWrite,
		restoreWrite
	} from '$lib/giving/givingSaver.js';
	import { openGivingList, saveToGivingList } from '$lib/giving/browser.js';
	import { nextStage, STAGE_LABEL } from '$lib/giving/stages.js';
	import { parseGivingRow } from '$lib/records/givingRow.js';
	import { wishlistRows } from '$lib/wishlist/items.js';

	/**
	 * Giving (Hush ADR 0005 GH #123, S9): the giver's own gift tracker (GH
	 * #226), for everyone in every Exchange and people in none. A grid with a
	 * column per person, or the same gifts by stage. All of it behind the ✓
	 * lock, which starts off here and locks again when you leave the tab.
	 *
	 * It reconciles each of your Exchanges for the Claims it may read
	 * (`visible`), opens those and the lists they belong to, and reads your
	 * own Giving List; `givingSources`, `givingView` and `trackerGrid` do the
	 * rest. Everything written here goes to the Giving List, which nobody
	 * else sees: stages, off-list gifts, people and their order. Claiming and
	 * unclaiming stay on that person's list. A Maybe's dial goes to its claim
	 * sheet there, which asks first: past Planned it's a claim, and other
	 * givers see those.
	 *
	 * @typedef {import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle} EntityHandle
	 * @typedef {import('$lib/service/HushServiceClient.js').ExchangeView} ExchangeView
	 * @typedef {import('$lib/exchange/exchange.js').FoundExchange} FoundExchange
	 * @typedef {import('$lib/giving/stages.js').Stage} Stage
	 * @typedef {import('$lib/giving/givingList.js').GivingEntry} GivingEntry
	 * @typedef {import('$lib/giving/grid.js').TrackerGift} TrackerGift
	 * @typedef {import('$lib/giving/grid.js').TrackerColumn} TrackerColumn
	 */

	/** How long after every reconcile answers to wait on lists still loading. */
	const SETTLE_MS = 5_000;
	/** Between tries at finding the Giving List. */
	const RETRY_MS = 5_000;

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
	/** Until it's found (or known not to exist), no dial can be trusted. */
	async function findGiving() {
		if (!accountId) return;
		while (!destroyed) {
			try {
				const h = await openGivingList(subscriptions, accountId);
				// A save got there first (it may have made the List).
				if (destroyed || giving) h?.release();
				else {
					giving = h;
					givingFound = true;
				}
				return;
			} catch {
				await new Promise((r) => setTimeout(r, RETRY_MS));
			}
		}
	}
	findGiving();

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
		// Before the Giving List is let go.
		if (ordering) saveOrder();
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

	const myExchanges = $derived(
		(exchanges ?? []).map((e) => {
			const { date, timeZone, mode } = parseExchangeSettings(e.description);
			return { id: e.id, name: e.name, date, timeZone, mode };
		})
	);
	const gathered = $derived.by(() => {
		const list = myExchanges.map((e) => {
			const data = dataOf(e.id);
			return {
				...e,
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
	const claimed = $derived(
		givingView({
			stages,
			sources: gathered.sources,
			maybes: maybeRows,
			dates: gathered.dates,
			timeZones: gathered.timeZones,
			now: new Date()
		})
	);

	/** Off-list gifts typed but not written yet. @type {Map<string, GivingEntry>} */
	let adding = $state.raw(new Map());
	const offList = $derived.by(() => {
		const saved = giving ? offListGifts(giving.data, giving.entityId) : [];
		const have = new Set(saved.map((g) => g.id));
		return [...saved, ...[...adding.values()].filter((g) => !have.has(g.id))].map((g) =>
			moving.has(g.id)
				? { ...g, record: { ...g.record, stage: moving.get(g.id) ?? null } }
				: g
		);
	});
	const people = $derived(giving ? trackerPeople(giving.data, giving.entityId) : []);
	/** The order on screen until it's saved, by column. */
	let order = $state.raw(/** @type {string[] | null} */ (null));

	const dates = $derived(upcoming(myExchanges, new Date()));
	const only = $derived(dates.find((d) => d.id === gridPrefs.only) ?? null);
	const layout = $derived({
		sources: gathered.sources,
		claims: claimed.claims,
		maybes: claimed.maybes,
		gifts: offList,
		people,
		exchanges: myExchanges,
		now: new Date(),
		order
	});
	const everyone = $derived(trackerGrid(layout));
	const grid = $derived(only ? trackerGrid({ ...layout, only: only.id }) : everyone);

	const empty = $derived(everyone.columns.length === 0 && everyone.past.length === 0);
	/**
	 * Still finding things. Without the Giving List there's no order to put
	 * people in, so it waits for that too, up to a point; but it never says
	 * there's nothing here before it has looked there.
	 */
	const loading = $derived(
		!failed && ((!stagesKnown && (empty || !settled)) || (empty && !(answered && settled)))
	);

	/** Gifts have shown since the tab opened: the gift box has had its look. */
	let looked = $state(false);
	$effect(() => {
		if (claimsLock.showing) looked = true;
	});

	let showPast = $state(false);
	/** The gift whose sheet is open. */
	let openId = $state(/** @type {string | null} */ (null));
	const openGift = $derived(
		[...everyone.columns.flatMap((c) => c.gifts), ...everyone.past].find(
			(g) => g.id === openId
		) ?? null
	);
	/** The column whose + is open. */
	let addingTo = $state(/** @type {string | null} */ (null));
	const addingColumn = $derived(everyone.columns.find((c) => c.key === addingTo) ?? null);
	let namingPerson = $state(false);
	let ordering = $state(false);
	/** Everyone's here, so an order made now is of everyone. */
	const canReorder = $derived(
		stagesKnown &&
			answered &&
			(settled ||
				(!gathered.waiting &&
					myExchanges.every((e) => !views.get(e.id) || dataOf(e.id)))) &&
			everyone.columns.length > 1
	);

	// Hiding the gifts closes whatever names them, for good.
	$effect(() => {
		if (claimsLock.showing) return;
		openId = null;
		addingTo = null;
		namingPerson = false;
		untrack(() => {
			if (ordering) saveOrder();
		});
	});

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

	const CANT_SAVE = 'Couldn’t save that. Check your connection and try again.';
	/** @param {string} [message] */
	const complain = (message = CANT_SAVE) => (toast = { key: ++toastKey, message });
	/** @param {string} message @param {string} hidden @param {() => Promise<unknown>} run */
	function offerUndo(message, hidden, run) {
		toast = null;
		undo = { key: ++toastKey, message, hidden, run };
		return undo.key;
	}

	/**
	 * Write to my Giving List, and read from whichever one that turned out to
	 * be: made just now, or a fresh one if the old is no longer private to me.
	 *
	 * @param {Parameters<typeof saveToGivingList<unknown>>[3]} write
	 */
	async function save(write) {
		if (!accountId) throw new Error('Not signed in');
		const { listId } = await saveToGivingList(subscriptions, accountId, giving, write);
		if (!destroyed && giving?.entityId !== listId) {
			giving?.release();
			giving = subscriptions.open(listId);
			givingFound = true;
		}
		return listId;
	}

	let taps = 0;
	/** Each gift's latest tap. @type {Map<string, number>} */
	const latest = new Map();

	/**
	 * Set a gift's stage: on screen at once, then on my own Giving List.
	 *
	 * @param {TrackerGift} g A claim or an off-list gift, never a Maybe.
	 * @param {Stage | null} stage `null`: as it was before any stage was set.
	 */
	async function setStage(g, stage) {
		const tap = ++taps;
		latest.set(g.id, tap);
		moving = new Map(moving).set(g.id, stage);
		const c = g.claim;
		try {
			await save(
				c
					? claimStageWrite(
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
						)
					: giftStageWrite(g.id, stage)
			);
		} finally {
			// Unless a later tap on it is still waiting its turn.
			if (latest.get(g.id) === tap) {
				const rest = new Map(moving);
				rest.delete(g.id);
				moving = rest;
			}
		}
	}

	/** @param {TrackerGift} g @param {Stage} stage */
	async function moveTo(g, stage) {
		// A claim's own, not the one its date gives it.
		const before = g.claim ? (stages.get(g.id) ?? null) : g.stage;
		const key = offerUndo(`“${g.name}”: ${STAGE_LABEL[stage]}.`, 'Done.', () =>
			setStage(g, before)
		);
		try {
			await setStage(g, stage);
		} catch (err) {
			console.error('Could not save the stage', err);
			if (undo?.key === key) undo = null;
			complain();
		}
	}

	/** @param {TrackerColumn} column @param {{ name: string, sure: boolean }} typed */
	async function addGift(column, { name, sure }) {
		const id = newId('item');
		const exchangeId = exchangeFor(column, dates, only?.id ?? null);
		/** @param {string} listId @param {Date} now */
		const row = (listId, now) =>
			newOffListGift({
				id,
				listId,
				name,
				personId: column.key,
				forName: column.name,
				exchangeId,
				stage: sure ? 'planned' : null,
				now
			});
		const shown = row('', new Date());
		adding = new Map(adding).set(id, {
			id,
			name: shown.name,
			record: parseGivingRow(shown.description)
		});
		try {
			await save(newRowWrite(row));
			return null;
		} catch (err) {
			console.error('Could not add the gift', err);
			// The sheet says so, unless it's gone.
			if (addingTo !== column.key) {
				complain(claimsLock.showing ? `Couldn’t add “${name}”. Please try again.` : CANT_SAVE);
			}
			return CANT_SAVE;
		} finally {
			const rest = new Map(adding);
			rest.delete(id);
			adding = rest;
		}
	}

	/** @param {string} name */
	async function addPerson(name) {
		const id = newId('item');
		try {
			await save(
				newRowWrite((listId, now) => newPersonRow({ id, listId, name, wishlistId: null, now }))
			);
		} catch (err) {
			console.error('Could not add the person', err);
			// The sheet says so, unless hiding the gifts closed it.
			if (!namingPerson) complain('Couldn’t add that person. Please try again.');
			return CANT_SAVE;
		}
		if (!namingPerson) return null;
		namingPerson = false;
		// They're in no Exchange, so one Exchange's grid wouldn't show them.
		gridPrefs.only = null;
		addingTo = id;
		return null;
	}

	/** @param {string[]} ids Rows of my Giving List. @param {string} message @param {string} hidden */
	async function remove(ids, message, hidden) {
		openId = null;
		addingTo = null;
		let from = '';
		try {
			from = await save(removeWrite(ids));
		} catch (err) {
			console.error('Could not remove it', err);
			complain('Couldn’t remove that. Please try again.');
			return;
		}
		offerUndo(message, hidden, () => save(restoreWrite(ids, from)));
	}
	/** @param {TrackerGift} g */
	const removeGift = (g) =>
		g.kind === 'maybe'
			? remove([g.id], `Removed “${g.name}” from your Maybes.`, 'Removed from your Maybes.')
			: remove([g.id], `Removed “${g.name}”.`, 'Removed.');
	/** Someone I added, and what I had down for them. @param {TrackerColumn} c */
	const removePerson = (c) =>
		remove(
			[
				...(c.rowId ? [c.rowId] : []),
				...offList.filter((g) => g.record.personId === c.key).map((g) => g.id)
			],
			`Removed ${c.name}.`,
			'Removed.'
		);

	/** Whose order it is: whoever turns up while it's open isn't put last. */
	let orderBefore = '';
	function startOrder() {
		order = everyone.columns.map((c) => c.key);
		orderBefore = order.join();
		ordering = true;
	}
	/** The people being put in order, as they stand. */
	const inOrder = $derived(everyone.columns.filter((c) => order?.includes(c.key)));

	/** Once, as the sheet closes: moving someone five places is one save. */
	async function saveOrder() {
		ordering = false;
		const mine = order;
		if (!mine) return;
		if (mine.join() === orderBefore) {
			order = null;
			return;
		}
		try {
			await save(orderWrite(inOrder));
		} catch (err) {
			console.error('Could not save the order', err);
			complain();
		} finally {
			if (order === mine) order = null;
		}
	}

	async function undoLast() {
		const last = undo;
		undo = null;
		try {
			await last?.run();
		} catch (err) {
			console.error('Could not undo', err);
			complain('Couldn’t undo that. Please try again.');
		}
	}
</script>

<h1 class="sr-only">Giving</h1>

<GivingTopRow
	{dates}
	hidden={!claimsLock.showing}
	{canReorder}
	onreorder={startOrder}
	onaddperson={() => (namingPerson = true)}
/>

<ClaimsLock />

{#if !claimsLock.showing}
	<LockedGift still={looked} />
{:else if loading}
	<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
		Looking for your gifts…
	</p>
{:else}
	{#if failed}
		<EmptyState title="Can’t load your exchanges">
			Check your connection, then
			<button type="button" class="font-bold text-ink underline" onclick={load}
				>try again</button
			>.
		</EmptyState>
		<div class="h-4"></div>
	{:else if empty}
		<EmptyState title="Nothing here yet">
			Gifts you plan to give, for everyone in every exchange, collect here. You
			can add people who aren’t in one too. Only you can see any of it.
		</EmptyState>
		<div class="mt-4 text-center">
			<Button variant="outline" onclick={() => (namingPerson = true)}
				>Add a person</Button
			>
		</div>
	{/if}

	{#if grid.columns.length === 0}
		{#if only}
			<p class="px-4 pt-12 text-center text-[15px] font-medium text-soft">
				Nothing down for {only.name} yet.
			</p>
		{/if}
	{:else if gridPrefs.view === 'stage'}
		<GivingBoard
			columns={grid.columns}
			prices={gridPrefs.prices}
			ready={stagesKnown}
			onstage={moveTo}
			onopen={(g) => (openId = g.id)}
		/>
	{:else}
		<GivingGrid
			columns={grid.columns}
			prices={gridPrefs.prices}
			ready={stagesKnown}
			onmove={(g) => moveTo(g, g.stage ? nextStage(g.stage) : 'planned')}
			onopen={(g) => (openId = g.id)}
			onadd={(c) => (addingTo = c.key)}
		/>
	{/if}

	{#if grid.past.length}
		<FoldButton
			label="Given before · {grid.past.length}"
			open={showPast}
			ontoggle={() => (showPast = !showPast)}
		/>
		{#if showPast}
			<ListCard label="Given before">
				{#each grid.past as g (g.id)}
					<li class="flex items-center pr-3 pl-1.5">
						<DialButton gift={g} ready={stagesKnown} onmove={() => moveTo(g, 'planned')} />
						<button
							type="button"
							class="min-w-0 flex-1 py-2.5 pl-1 text-left"
							onclick={() => (openId = g.id)}
						>
							<ListRowText name={giftLabel(g)} meta={g.person && `for ${g.person}`} />
						</button>
					</li>
				{/each}
			</ListCard>
		{/if}
	{/if}
	<!-- So the end scrolls clear of the toasts and Help. -->
	<div class={gridPrefs.help ? 'h-44' : 'h-20'} aria-hidden="true"></div>
{/if}

{#if openGift}
	{@const g = openGift}
	<GiftSheet
		gift={g}
		exchange={myExchanges.find((e) => e.id === g.exchangeId)?.name ?? ''}
		ready={stagesKnown}
		onstage={(stage) => {
			moveTo(g, stage);
			// Closed, so the Undo under it can be reached. Last: `g` goes with it.
			openId = null;
		}}
		onremove={() => removeGift(g)}
		onclose={() => (openId = null)}
	/>
{/if}
{#if addingColumn}
	{@const c = addingColumn}
	{#key c.key}
		<AddGiftSheet
			person={c.name}
			hasList={Boolean(c.wishlistId)}
			onadd={(typed) => addGift(c, typed)}
			onremove={c.wishlistId ? undefined : () => removePerson(c)}
			onclose={() => (addingTo = null)}
		/>
	{/key}
{/if}
{#if namingPerson}
	<NewPersonSheet onadd={addPerson} onclose={() => (namingPerson = false)} />
{/if}
{#if ordering}
	<ReorderSheet
		people={inOrder}
		onorder={(keys) => (order = keys)}
		onclose={saveOrder}
	/>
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
	{/if}
	{#if toast}
		{#key toast.key}
			<div class="max-w-full"><Toast message={toast.message} /></div>
		{/key}
	{/if}
	{#if gridPrefs.help && claimsLock.showing && !loading}
		<StageKey board={gridPrefs.view === 'stage'} />
	{/if}
</div>
