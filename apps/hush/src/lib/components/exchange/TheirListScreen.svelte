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
	import UndoToast from '$lib/components/ui/UndoToast.svelte';
	import { personColour } from '$lib/exchange/personColour.js';
	import ClaimSheet from '$lib/components/exchange/ClaimSheet.svelte';
	import RemovedItemRow from '$lib/components/exchange/RemovedItemRow.svelte';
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
	import { page } from '$app/state';
	import { afterNavigate, replaceState } from '$app/navigation';
	import ClaimsLock from '$lib/components/claims/ClaimsLock.svelte';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import { wishlistRows } from '$lib/wishlist/items.js';
	import { giverView, lockedView, raiseTarget } from '$lib/claims/giverView.js';
	import { claimStages, givingRows, maybeFor, newGivingItem } from '$lib/giving/givingList.js';
	import {
		givingListForWrite,
		openGivingList,
		saveClaimStage
	} from '$lib/giving/browser.js';
	import { isStage, STAGE_LABEL } from '$lib/giving/stages.js';
	import { emptyGivingRow } from '$lib/records/givingRow.js';
	import {
		claimQuantity,
		claimRows,
		claimsSectionOf,
		keepClaim,
		keptClaimIds,
		mineOf,
		newClaimItem,
		pendingWrites,
		rememberClaim,
		signWhenLanded,
		snapshotOf,
		writtenCounts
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
	 * S8 (GH #136): Unclaim (a row's count set to 0) and Undo for about 10 s
	 * after a claim or an Unclaim; claiming again raises your own row
	 * (`raiseTarget`). Your own rows read at the count you last wrote: the
	 * service's `visible.myCounts`, then this screen's own writes. A row of
	 * yours that keeps reading otherwise (someone else changed it, or djibb
	 * refused your write) asks for a reconcile, which restores or corrects
	 * it. Claims on items gone from the list are listed after it.
	 *
	 * S9 (GH #137): the ✓ lock (Hush ADR 0005, `lock.js`). While it's off the
	 * list reads as any other giver sees it (`lockedView`): nothing says
	 * which claims are yours. Off to start in an assigned Exchange, on in an
	 * open one. The claim sheet still says "You’re already getting this",
	 * and offers "Save as a Maybe": a row on your own Giving List, never in
	 * Claims(W). `?claim=<item>` (from a Maybe on the Giving tab) opens the
	 * claim sheet for that item; with `&stage=bought` (its stage dial, GH
	 * #226) the sheet says what claiming does, and the claim gets that stage.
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
	// svelte-ignore state_referenced_locally
	claimsLock.send({ type: 'enter', scope: `exchange:${suffix}` });
	/** The item a Maybe's "Claim" (Giving tab) asked for, once. */
	let claimAsked = $state(page.url.searchParams.get('claim'));
	const askedStage = page.url.searchParams.get('stage');
	/** The stage the open claim sheet was asked for, if any (GH #226). */
	let claimingStage = $state(
		/** @type {import('$lib/giving/stages.js').Stage | null} */ (null)
	);

	/** A toast while the ✓ lock is off: it never names the item (S9). */
	const LOCKED_TOAST = 'Done.';

	/** How long to wait on djibb before saying it isn't coming. */
	const PATIENCE_MS = 10_000;

	let ready = $state(false);
	let view = $state.raw(
		/** @type {import('$lib/service/HushServiceClient.js').ExchangeView | null} */ (
			null
		)
	);
	/**
	 * This screen's own count writes: claim row id → the count it set, and
	 * when (`seq`). They are newer than any answer the service gave before
	 * them, so they win (`writtenCounts`) until a fresh answer can speak for
	 * them.
	 */
	let writes = $state.raw(
		/** @type {Map<string, import('$lib/claims/claims.js').Write>} */ (new Map())
	);
	let writeSeq = 0;

	/** @param {string} id @param {number} count */
	function recordWrite(id, count) {
		writes = new Map(writes).set(id, { count, seq: ++writeSeq });
	}

	/**
	 * Reconcile and take the answer. Of this screen's writes, only those
	 * made before the request was sent and no longer read by their rows
	 * (refused and rolled back, or overwritten since) are dropped: the
	 * answer, read from the audit log, speaks for those. A write made while
	 * the request was out stays (`pendingWrites`).
	 */
	async function reconcileNow() {
		const sentAt = writeSeq;
		const v = await hushService.reconcile(exchangeId);
		view = v;
		writes = pendingWrites(writes, claimData, sentAt);
		return v;
	}

	reconcileNow()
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
	// ✓s start off in an assigned Exchange, on in an open one (ADR 0005);
	// off until the mode is known.
	$effect(() => {
		if (settings) {
			claimsLock.send({
				type: 'default',
				scope: `exchange:${suffix}`,
				on: settings.mode !== 'assigned'
			});
		}
	});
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
	// The count I last wrote to each of my rows (S8): a 0 there is my own
	// Unclaim; a row reading otherwise was changed by someone else.
	const counts = $derived(
		writtenCounts(
			mine,
			claimsId ? view?.visible?.myCounts?.[claimsId] : undefined,
			writes
		)
	);
	const all = $derived(
		giverView(
			rows,
			claimData,
			{
				id: exchangeId,
				dates: { [exchangeId]: settings?.date ?? null },
				timeZones: { [exchangeId]: settings?.timeZone ?? null },
				// Claims from other Exchanges whose occasion is over (S8).
				given: new Set(
					(claimsId ? view?.visible?.given?.[claimsId] : undefined) ?? []
				),
				named
			},
			new Date(),
			counts
		)
	);
	// What's on screen: with the ✓ lock off, the list as any other giver
	// reads it (S9). Everything else here (the claim sheet, Unclaim's
	// targets, the tamper check) works from `all`.
	const shown = $derived(claimsLock.showing ? all : lockedView(all));
	const states = $derived(
		/** @type {(ItemState & { row: import('$lib/wishlist/items.js').Row })[]} */ (
			shown.filter((s) => s.row)
		)
	);
	/** My claims on items no longer on the list (GH #118). */
	const removed = $derived(shown.filter((s) => s.removed));

	// A row of mine that reads other than I wrote: someone else changed it,
	// or djibb refused my write and rolled it back. If it still does after
	// a moment (my own write is applied at once, so it's not just landing),
	// ask for a reconcile: it restores the row from the audit log (S7) for
	// everyone, and its answer settles my own count. Once per mismatch.
	const mismatch = $derived(
		all
			.flatMap((s) => [...s.mine, ...s.myRetracted])
			.filter((m) => m.tampered)
			.map((m) => `${m.id}:${m.count}`)
			.sort()
			.join(',')
	);
	// Cleared once the mismatch is gone, so the same tamper again (after a
	// restore) asks again.
	let askedFor = '';
	$effect(() => {
		const sig = mismatch;
		if (!sig) {
			askedFor = '';
			return;
		}
		if (sig === askedFor) return;
		const timer = setTimeout(() => {
			askedFor = sig;
			reconcileNow().catch(() => {});
		}, 3_000);
		return () => clearTimeout(timer);
	});
	const wanted = $derived(states.filter((s) => !s.taken));
	const taken = $derived(states.filter((s) => s.taken));
	let showTaken = $state(false);

	/** Claims on removed items I said I'm still giving (this device). */
	let kept = $state.raw(
		/** @type {Set<string>} */ (
			accountId ? keptClaimIds(localStore, accountId) : new Set()
		)
	);
	/** @param {ItemState} s */
	function keepGiving(s) {
		if (!accountId) return;
		for (const m of s.mine) keepClaim(localStore, accountId, m.id);
		kept = keptClaimIds(localStore, accountId);
	}

	/** Can this giver claim here at all: Claims(W) handed over and synced. */
	const canClaim = $derived(Boolean(visibleClaims && section));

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
			await reconcileNow();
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

	/** The item whose claim sheet is open; read whole from `all`, lock or not. */
	let claimingId = $state(/** @type {string | null} */ (null));
	const claiming = $derived(
		claimingId ? (all.find((s) => s.id === claimingId && s.row) ?? null) : null
	);
	// A Maybe's "Claim" on the Giving tab lands here with `?claim=<item>`:
	// the normal claim sheet, once the list and its Claims are ready.
	// It's taken out of the URL at once, so Back or a reload never opens the
	// sheet again; and never opened over a claim I already hold on it.
	// After the navigation lands (on a cold load too, e.g. a new tab), once
	// the router can take a `replaceState`; it's only tidying, so a refusal
	// is ignored.
	afterNavigate(({ to }) => {
		if (!to?.url.searchParams.has('claim')) return;
		const url = new URL(to.url);
		url.searchParams.delete('claim');
		url.searchParams.delete('stage');
		try {
			replaceState(url, page.state);
		} catch (err) {
			console.warn('Could not tidy the claim request out of the URL', err);
		}
	});
	$effect(() => {
		if (!claimAsked || !canClaim || !loaded) return;
		const asked = all.find((s) => s.id === claimAsked && s.row);
		if (asked && !asked.mine.some((m) => m.status === 'claimed')) {
			claimingId = asked.id;
			claimingStage = isStage(askedStage) ? askedStage : null;
		}
		claimAsked = null;
	});

	// The giver's own Giving List, for Maybes (S9): found, never made, until
	// they save one. Only they can read it; nothing here goes to Claims(W).
	let giving = $state.raw(/** @type {EntityHandle | null} */ (null));
	let gone = false;
	onDestroy(() => {
		gone = true;
		giving?.release();
	});
	if (accountId) {
		openGivingList(subscriptions, accountId)
			.then((h) => {
				if (gone) h?.release();
				else giving = h;
			})
			.catch(() => {});
	}
	const maybes = $derived(giving ? givingRows(giving.data, giving.entityId) : []);
	const claimStage = $derived(
		giving ? claimStages(giving.data, giving.entityId) : null
	);
	/** Past Planned in my tracker (GH #226). @param {string} claimId */
	const underway = (claimId) => (claimStage?.get(claimId) ?? 'planned') !== 'planned';

	/**
	 * Save an item as a Maybe: one row on my own Giving List (made the first
	 * time), with Undo. Nothing changes in Claims(W): it marks nothing as
	 * taken, and no other giver or giftee can see it.
	 *
	 * @param {ItemState} item
	 * @returns {Promise<string | null>}
	 */
	async function saveMaybe(item) {
		if (!accountId || !item.row || !visibleClaims) {
			return 'This list isn’t ready yet. Try again in a moment.';
		}
		const wishlistId = visibleClaims.wishlistId;
		const message = `Saved “${item.name}” as a Maybe.`;
		try {
			// Checked private to me just now, every time (a List someone
			// handed me with themselves still on it is left for a fresh one).
			const h = await givingListForWrite(subscriptions, accountId, giving);
			if (h !== giving) {
				if (gone) {
					h.release();
					return null;
				}
				giving?.release();
				giving = h;
			}
			if (maybeFor(givingRows(h.data, h.entityId), wishlistId, item.id)) {
				// Already saved: say so, the same words either way.
				undo = null;
				toast = { key: ++toastKey, message, hidden: LOCKED_TOAST };
				return null;
			}
			const id = newId('item');
			await h.mutate.createListItem({
				item: newGivingItem({
					id,
					listId: h.entityId,
					name: item.row.name,
					record: {
						...emptyGivingRow(),
						forName: person?.name ?? '',
						wishlistId,
						itemId: item.id,
						exchangeId,
						link: item.row.fields.links[0] ?? '',
						price: item.row.fields.price
					},
					now: new Date()
				})
			});
			const { mutate } = h;
			toast = null;
			undo = {
				key: ++toastKey,
				message,
				run: () => mutate.archiveListItem({ id })
			};
			return null;
		} catch (err) {
			console.error('Could not save the Maybe', err);
			return 'Couldn’t save that. Check your connection and try again.';
		}
	}

	/** `hidden`: what it says while the ✓ lock is off, when `message` names an item. */
	let toast = $state(
		/** @type {{ key: number, message: string, hidden?: string } | null} */ (null)
	);
	let toastKey = 0;
	$effect(() => {
		if (!toast) return;
		const timer = setTimeout(() => (toast = null), 4_000);
		return () => clearTimeout(timer);
	});

	/**
	 * "Claimed “Scarf”. Undo" (GH #118): for about 10 s, Undo puts each row
	 * back to the count it had. A new claim goes back to 0 (retracted): a
	 * giver can't delete a row, only set its count. A Maybe's Undo archives
	 * it (S9).
	 *
	 * @type {{ key: number, message: string, hidden?: string, run: () => Promise<unknown> } | null}
	 */
	let undo = $state.raw(null);

	/**
	 * Set my own rows' counts. Optimistic, so the screen moves at once;
	 * djibb applies it on sync. No `expected`: it's my own row, and my
	 * latest word on it should stand. Each write is recorded as soon as it
	 * lands, so a throw part-way still remembers the ones before it.
	 *
	 * @param {{ id: string, count: number }[]} sets
	 */
	async function setCounts(sets) {
		if (!claims) throw new Error('Claims not open');
		for (const { id, count } of sets) {
			await claims.mutate.setItemQuantity({
				itemId: id,
				quantity: claimQuantity(count)
			});
			recordWrite(id, count);
		}
	}

	/**
	 * Unclaim: my rows on it set to 0 (retracted, hidden from everyone),
	 * with Undo.
	 *
	 * @param {import('$lib/claims/giverView.js').MyClaim[]} mine
	 * @param {string} name
	 */
	async function unclaim(mine, name) {
		try {
			await setCounts(mine.map((m) => ({ id: m.id, count: 0 })));
		} catch (err) {
			console.error('Could not unclaim the item', err);
			toast = { key: ++toastKey, message: 'Couldn’t unclaim that. Please try again.' };
			return;
		}
		toast = null;
		const restore = mine.map((m) => ({ id: m.id, count: m.count }));
		undo = {
			key: ++toastKey,
			message: `Unclaimed “${name}”.`,
			run: () => setCounts(restore)
		};
	}

	async function undoLast() {
		const last = undo;
		undo = null;
		if (!last) return;
		try {
			await last.run();
		} catch (err) {
			console.error('Could not undo', err);
			toast = { key: ++toastKey, message: 'Couldn’t undo that. Please try again.' };
		}
	}

	/**
	 * Claim an item. Claiming again raises my own row (GH #118,
	 * `raiseTarget`): my live claim, or one I retracted, made here with the
	 * same note. Otherwise one new row in Claims(W). Either lands
	 * optimistically, so the item moves to Taken at once; djibb applies it
	 * on sync.
	 *
	 * @param {ItemState} item
	 * @param {{ count: number, note: string }} input
	 * @param {import('$lib/giving/stages.js').Stage | null} stage Set on my
	 *   Giving List once it's claimed (GH #226).
	 * @returns {Promise<string | null>}
	 */
	async function claim(item, { count, note }, stage) {
		if (!claims || !section || !visibleClaims || !item.row || !settings) {
			return 'This list isn’t ready for claims yet. Try again in a moment.';
		}
		const message = `Claimed “${item.name}”.`;
		const target = raiseTarget(item, note, exchangeId, underway);
		if (target) {
			try {
				await setCounts([{ id: target.id, count: target.count + count }]);
			} catch (err) {
				console.error('Could not claim the item', err);
				return 'Couldn’t claim that. Please try again.';
			}
			toast = null;
			undo = { key: ++toastKey, message, run: () => setCounts([target]) };
			if (stage) stageClaim(item, target.id, stage);
			return null;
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
		recordWrite(id, Math.max(1, Math.floor(count)));
		if (accountId) rememberClaim(localStore, accountId, id);
		// A named claim (`Sign: now`, GH #114): the service signs it once it
		// reaches djibb. Never awaited: the claim is already made, and if
		// the service is down it stays anonymous until the next reconcile.
		if (settings.signing === 'now') {
			const wishlistId = visibleClaims.wishlistId;
			void signWhenLanded(() => hushService.signClaim(wishlistId, id));
		}
		toast = null;
		undo = { key: ++toastKey, message, run: () => setCounts([{ id, count: 0 }]) };
		if (stage) stageClaim(item, id, stage);
		return null;
	}

	/**
	 * Give a claim just made the stage its Maybe was moved to (GH #226), on
	 * my own Giving List. The claim stands either way and its Undo is up
	 * already, so nothing waits on this: the toast says how it went, and
	 * Undo takes back both.
	 *
	 * @param {ItemState} item
	 * @param {string} claimId
	 * @param {import('$lib/giving/stages.js').Stage} stage
	 */
	function stageClaim(item, claimId, stage) {
		const claimed = undo;
		if (!accountId || !visibleClaims || !item.row || !claimed) return;
		const account = accountId;
		const gift = {
			claimId,
			name: item.row.name,
			forName: person?.name ?? '',
			wishlistId: visibleClaims.wishlistId,
			itemId: item.id,
			exchangeId,
			price: item.row.fields.price
		};
		const saving = saveClaimStage(subscriptions, account, giving, gift, stage);
		const run = async () => {
			await claimed.run();
			const saved = await saving.catch(() => null);
			if (saved) await saveClaimStage(subscriptions, account, giving, gift, saved.before);
		};
		undo = { ...claimed, run };
		/** Same key: the toast's ten seconds carry on. @param {string} message @param {string} [hidden] */
		const say = (message, hidden) => {
			if (undo?.key === claimed.key) undo = { ...undo, message, hidden };
		};
		saving.then(
			({ listId }) => {
				if (!gone && giving?.entityId !== listId) {
					giving?.release();
					giving = subscriptions.open(listId);
				}
				say(`Claimed “${item.name}”: ${STAGE_LABEL[stage]}.`);
			},
			(err) => {
				console.error('Could not save the stage', err);
				say(
					`Claimed “${item.name}”, but couldn’t mark it ${STAGE_LABEL[stage]}.`,
					'Claimed, but couldn’t save its stage.'
				);
			}
		);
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
		onclaim={canClaim
			? () => {
					claimingStage = null;
					claimingId = s.id;
				}
			: undefined}
		onunclaim={canClaim ? (m) => unclaim([m], s.name) : undefined}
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
	{#if visibleClaims}
		<!-- The ✓ lock: its Gifts button is beside the tabs (ADR 0005, GH #232). -->
		<ClaimsLock />
	{/if}
	<SectionTitle title="Their list" count={rows.length} />
	{#if rows.length === 0}
		{#if removed.length === 0}
			<EmptyState title="Nothing on it yet">
				{person.name} hasn’t added anything yet.
			</EmptyState>
		{/if}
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
	{#if removed.length}
		<!-- Only your own claims bring a removed item here (GH #118). -->
		<SectionTitle title="Gone from their list" count={removed.length} />
		<ListCard label="Gone from their list">
			{#each removed as s (s.id)}
				<RemovedItemRow
					item={s}
					kept={s.mine.every((m) => kept.has(m.id))}
					onkeep={() => keepGiving(s)}
					onretract={canClaim ? (mine) => unclaim(mine, s.name) : undefined}
				/>
			{/each}
		</ListCard>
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
				<!-- Every Undo names an item (claimed, unclaimed, a Maybe): neutral while locked. -->
				<UndoToast
					message={claimsLock.showing ? undo.message : (undo.hidden ?? LOCKED_TOAST)}
					onundo={undoLast}
					ondismiss={() => (undo = null)}
				/>
			</div>
		{/key}
	{:else if toast}
		{#key toast.key}
			<div class="max-w-full">
				<Toast message={claimsLock.showing ? toast.message : (toast.hidden ?? toast.message)} />
			</div>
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
			stage={claimingStage}
			onclaim={(input) => claim(item, input, claimingStage)}
			raises={(note) => raiseTarget(item, note, exchangeId, underway) !== null}
			locked={!claimsLock.showing}
			maybe={Boolean(
				visibleClaims && maybeFor(maybes, visibleClaims.wishlistId, item.id)
			)}
			onmaybe={() => saveMaybe(item)}
			onclose={() => {
				claimingId = null;
				claimingStage = null;
			}}
		/>
	{/key}
{/if}
