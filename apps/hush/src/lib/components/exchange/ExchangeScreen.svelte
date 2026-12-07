<script>
	import { onDestroy } from 'svelte';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import IconSettings from '@tabler/icons-svelte/icons/settings';
	import IconUserPlus from '@tabler/icons-svelte/icons/user-plus';
	import { newId } from '@djibb/protocol/id';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import PersonCard from '$lib/components/exchange/PersonCard.svelte';
	import AddPersonSheet from '$lib/components/exchange/AddPersonSheet.svelte';
	import LinkSheet from '$lib/components/exchange/LinkSheet.svelte';
	import ExchangeSheet from '$lib/components/exchange/ExchangeSheet.svelte';
	import { getEntitySubscriptions } from '$lib/entities/EntitySubscriptions.svelte.js';
	import { tokenStore } from '$lib/auth/browser.js';
	import { hushService } from '$lib/service/browser.js';
	import { HushServiceError } from '$lib/service/HushServiceClient.js';
	import {
		joinUrl,
		newSlotItem,
		peopleCards,
		refusalMessage
	} from '$lib/exchange/exchange.js';
	import {
		exchangeTitle,
		formatExchangeSettings,
		parseExchangeSettings
	} from '$lib/records/exchangeSettings.js';

	/**
	 * One Exchange: the people grid (Hush ADR 0005 GH #122). The Organizer
	 * also sees who has joined, sends each person their link from their
	 * card's ⋮, adds people from the footer and changes settings behind the
	 * gear (GH #123).
	 *
	 * @typedef {import('$lib/service/HushServiceClient.js').ExchangeView} ExchangeView
	 * @typedef {import('$lib/exchange/exchange.js').PersonCard} Card
	 */

	/**
	 * Mounted once per Exchange: the route keys it on the suffix, so moving
	 * from one Exchange to another starts fresh.
	 *
	 * @type {{ suffix: string }}
	 */
	let { suffix } = $props();

	const subscriptions = getEntitySubscriptions();
	// svelte-ignore state_referenced_locally
	const listId = `l/${suffix}`;
	const accountId = tokenStore.read()?.accountId ?? null;
	const handle = subscriptions.open(listId);
	onDestroy(() => handle.release());

	let view = $state.raw(/** @type {ExchangeView | null} */ (null));
	/** @type {string | null} */
	let problem = $state(null);
	/** @type {string | null} */
	let notice = $state(null);

	/** @param {unknown} err */
	function explain(err) {
		if (err instanceof HushServiceError) {
			return refusalMessage(err.reason, err.detail, {});
		}
		return refusalMessage(null, {}, {});
	}

	let reconciling = false;
	let again = false;
	let retries = 0;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let retryTimer;
	onDestroy(() => clearTimeout(retryTimer));

	async function reconcile() {
		if (reconciling) {
			again = true;
			return;
		}
		reconciling = true;
		clearTimeout(retryTimer);
		try {
			view = await hushService.reconcile(listId);
			problem = null;
			retries = 0;
		} catch (err) {
			if (!view) problem = explain(err);
			// A just-made Exchange reaches djibb a moment after it shows here,
			// so the service can't see it yet: try again shortly.
			if (retries < 5) {
				retries += 1;
				retryTimer = setTimeout(reconcile, 1500 * retries);
			}
		} finally {
			reconciling = false;
			if (again) {
				again = false;
				reconcile();
			}
		}
	}

	const root = $derived(
		/** @type {{ name?: string, description?: string, authorization_rules?: { authorized_accounts?: Record<string, unknown> } } | undefined} */ (
			handle.data[listId]
		)
	);
	const settings = $derived(parseExchangeSettings(root?.description));
	const title = $derived(root ? exchangeTitle(root.name ?? '', settings) : '');
	const cards = $derived(
		root
			? peopleCards(handle.data, listId, {
					mySlotId: view?.mySlotId ?? null,
					slots: view?.slots ?? null
				})
			: []
	);
	// The List's own rules say who organizes it, even before the service
	// has answered (a viewer can read member roles too).
	const myRole = $derived(
		/** @type {{ role?: string } | undefined} */ (
			root?.authorization_rules?.authorized_accounts?.[accountId ?? '']
		)?.role
	);
	const organizer = $derived(
		view?.organizer ?? (myRole === 'owner' || myRole === 'admin')
	);
	const joinedCount = $derived(cards.filter((c) => c.joined || c.you).length);

	// Reconcile on open, and again whenever the List's members or people
	// change (someone joined, the service was made admin, a card added).
	const shape = $derived(
		JSON.stringify([
			Object.keys(root?.authorization_rules?.authorized_accounts ?? {}).sort(),
			cards.map((c) => c.id)
		])
	);
	$effect(() => {
		void shape;
		reconcile();
	});

	const dateText = $derived.by(() => {
		if (!settings.date) return '';
		const [y, m, d] = settings.date.split('-').map(Number);
		return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
			month: 'long',
			day: 'numeric',
			timeZone: 'UTC'
		});
	});
	const subtitle = $derived(
		[
			dateText,
			settings.mode === 'assigned' ? 'Names drawn' : 'Everyone gives to anyone',
			organizer ? 'You organize this' : ''
		]
			.filter(Boolean)
			.join(' · ')
	);

	let adding = $state(false);
	/**
	 * The name and description as they were when the settings sheet opened:
	 * the save is guarded on these, so a change made elsewhere meanwhile is
	 * never overwritten.
	 */
	let editing = $state.raw(
		/** @type {{ name: string, description: string } | null} */ (null)
	);
	let linkFor = $state.raw(/** @type {Card | null} */ (null));

	/** @param {string} name */
	async function addPerson(name) {
		try {
			await handle.mutate.createListItem({
				item: newSlotItem({ id: newId('item'), listId, name, now: new Date() })
			});
			return null;
		} catch (err) {
			console.error('Could not add the person', err);
			return 'Couldn’t add them. Please try again.';
		}
	}

	/**
	 * The join link for `card`, never logged.
	 *
	 * @param {Card} card
	 * @param {boolean} reissue
	 */
	async function getLink(card, reissue) {
		try {
			const { code } = await hushService.link(listId, card.id, { reissue });
			return { url: joinUrl(location.origin, code) };
		} catch (err) {
			return { error: explain(err) };
		}
	}

	/** @param {Card} card */
	async function takeSlot(card) {
		try {
			await hushService.bindMe(listId, card.id);
			notice = `You’re ${card.name} in this exchange.`;
			await reconcile();
		} catch (err) {
			notice = explain(err);
		}
	}

	/**
	 * @param {import('$lib/exchange/exchange.js').ExchangeDraft} draft
	 * @param {{ name: string, description: string }} opened
	 */
	async function saveSettings({ name, settings: next }, opened) {
		const current = opened.description;
		const description = formatExchangeSettings(next);
		try {
			// Guarded: a change made elsewhere meanwhile isn't overwritten.
			if (description !== current) {
				await handle.mutate.setDescription({
					listId,
					description,
					expected: { description: current }
				});
			}
			if (name !== opened.name) {
				await handle.mutate.renameList({
					listId,
					name,
					expected: { name: opened.name }
				});
			}
			return null;
		} catch (err) {
			console.error('Could not save the settings', err);
			return 'Couldn’t save that. Please try again.';
		}
	}
</script>

<header
	class="flex items-start justify-between gap-2 border-b border-line bg-white px-2 py-3"
>
	<a href="/exchanges" class="p-2 text-soft" aria-label="All exchanges">
		<IconChevronLeft size={24} aria-hidden="true" />
	</a>
	<div class="min-w-0 flex-1 py-1">
		<h1 class="truncate text-xl font-bold">{title || 'Exchange'}</h1>
		{#if subtitle}<p class="text-sm text-soft">{subtitle}</p>{/if}
	</div>
	{#if organizer}
		<button
			type="button"
			class="p-2 text-soft"
			aria-label="Exchange settings"
			onclick={() =>
				(editing = {
					name: root?.name ?? '',
					description: root?.description ?? ''
				})}
		>
			<IconSettings size={24} stroke={1.5} aria-hidden="true" />
		</button>
	{/if}
</header>

{#if notice}
	<p
		class="mx-4 mt-3 rounded-lg bg-accent-wash px-3 py-2 text-sm text-accent"
		role="status"
	>
		{notice}
	</p>
{/if}

{#if !root}
	{#if problem}
		<EmptyState title="Can’t open this exchange">{problem}</EmptyState>
	{:else}
		<p class="px-4 pt-16 text-center text-sm text-soft" role="status">
			Opening the exchange…
		</p>
	{/if}
{:else if cards.length === 0}
	<EmptyState title="Nobody here yet">
		{organizer
			? 'Add the people taking part. Each one gets their own link to join.'
			: 'The organizer hasn’t added anyone yet.'}
	</EmptyState>
{:else}
	<h2 class="px-4 pt-4 pb-2 text-xs tracking-wider text-soft uppercase">
		People
	</h2>
	<ul class="grid grid-cols-3 gap-3 px-4" aria-label="People">
		{#each cards as card (card.id)}
			<PersonCard
				{card}
				{organizer}
				canTakeIt={organizer && !view?.mySlotId}
				onlink={() => (linkFor = card)}
				onme={() => takeSlot(card)}
			/>
		{/each}
	</ul>
	<div class="h-24" aria-hidden="true"></div>
{/if}

{#if organizer && root}
	<!-- The thumb zone, above the tab bar. -->
	<div
		class="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 mx-auto flex max-w-md items-center justify-between gap-3 border-t border-line bg-white px-4 py-2"
	>
		<span class="text-sm text-soft">
			{joinedCount} of {cards.length} joined
		</span>
		<button
			type="button"
			class="flex items-center gap-1.5 rounded-full bg-accent py-2.5 pr-4 pl-3 font-semibold text-white"
			onclick={() => (adding = true)}
		>
			<IconUserPlus size={20} aria-hidden="true" />
			Add people
		</button>
	</div>
{/if}

{#if adding}
	<AddPersonSheet onadd={addPerson} onclose={() => (adding = false)} />
{/if}

{#if linkFor}
	{@const card = linkFor}
	{#key card.id}
		<LinkSheet
			slot={card.name}
			exchange={title}
			getLink={(reissue) => getLink(card, reissue)}
			onclose={() => {
				linkFor = null;
				reconcile();
			}}
		/>
	{/key}
{/if}

{#if editing}
	{@const opened = editing}
	<ExchangeSheet
		initial={{
			name: opened.name,
			settings: parseExchangeSettings(opened.description)
		}}
		title="Exchange settings"
		submitLabel="Save"
		onsave={(draft) => saveSettings(draft, opened)}
		onclose={() => (editing = null)}
	/>
{/if}
