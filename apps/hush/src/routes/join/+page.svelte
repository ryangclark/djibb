<script>
	import { goto, replaceState } from '$app/navigation';
	import { onMount } from 'svelte';
	import { tokenStore, localStore, sessionStore } from '$lib/auth/browser.js';
	import { isExpired } from '$lib/auth/tokenStore.js';
	import { hushService } from '$lib/service/browser.js';
	import { HushServiceError } from '$lib/service/HushServiceClient.js';
	import {
		forgetJoinCode,
		refusalMessage,
		rememberExchange,
		takeJoinCode
	} from '$lib/exchange/exchange.js';

	/**
	 * A join link's page (Hush ADR 0002 GH #117). Before sign-in it shows
	 * only the Exchange, its Organizer, its date and the slot; then "You're
	 * joining as Grandma: yes / no".
	 *
	 * The code arrives in the URL fragment, which no server sees. It moves
	 * to this tab's session storage (so it survives sign-in) and leaves the
	 * address bar at once. It is never logged.
	 *
	 * @typedef {import('$lib/service/HushServiceClient.js').JoinPreview} JoinPreview
	 */

	/** @type {'loading' | 'ready' | 'refused' | 'declined' | 'joining'} */
	let phase = $state('loading');
	let preview = $state.raw(/** @type {JoinPreview | null} */ (null));
	/** @type {string} */
	let message = $state('');
	let needsSignIn = $state(false);
	/** @type {string | null} */
	let code = null;

	const credential = tokenStore.read();
	const signedIn = credential !== null && !isExpired(credential);

	/** @param {unknown} err */
	function refuse(err) {
		if (err instanceof HushServiceError && err.status === 401) {
			message = 'Your sign-in has ended. Sign in again to join.';
			needsSignIn = true;
		} else {
			message = refusalMessage(
				err instanceof HushServiceError ? err.reason : null,
				err instanceof HushServiceError ? err.detail : {},
				{ organizer: preview?.organizer }
			);
		}
		phase = 'refused';
	}

	onMount(async () => {
		code = takeJoinCode(location.hash, sessionStore);
		// Out of the address bar and history at once; shallow, so the page stays.
		if (location.hash) replaceState('/join', {});
		if (!code) {
			message =
				'This link is missing a piece. Open it again from the message it came in.';
			phase = 'refused';
			return;
		}
		try {
			preview = await hushService.previewJoin(code);
			phase = 'ready';
		} catch (err) {
			refuse(err);
		}
	});

	const dateText = $derived.by(() => {
		if (!preview?.date) return '';
		const [y, m, d] = preview.date.split('-').map(Number);
		return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
			weekday: 'long',
			month: 'long',
			day: 'numeric',
			year: 'numeric',
			timeZone: 'UTC'
		});
	});

	async function yes() {
		if (!code) return;
		phase = 'joining';
		try {
			const { exchangeId } = await hushService.join(code);
			forgetJoinCode(sessionStore);
			if (credential)
				rememberExchange(localStore, credential.accountId, exchangeId);
			goto(`/exchanges/${exchangeId.slice(exchangeId.indexOf('/') + 1)}`, {
				replaceState: true
			});
		} catch (err) {
			refuse(err);
		}
	}

	function no() {
		forgetJoinCode(sessionStore);
		phase = 'declined';
	}

	function signIn() {
		goto(`/sign-in?${new URLSearchParams({ returnTo: '/join' })}`);
	}
</script>

<main class="mx-auto flex min-h-svh max-w-md flex-col px-6 pt-16 pb-10">
	<p class="text-sm font-bold tracking-tight text-accent">Hush</p>

	{#if phase === 'loading'}
		<p class="mt-8 text-soft" role="status">Opening your link…</p>
	{:else if phase === 'refused'}
		<h1 class="mt-4 text-2xl font-bold">This link can’t be used</h1>
		<p class="mt-3 text-soft">{message}</p>
		{#if needsSignIn}
			<button
				type="button"
				class="mt-8 rounded-full bg-accent py-3 font-semibold text-white"
				onclick={signIn}
			>
				Sign in
			</button>
		{:else}
			<a href="/" class="mt-8 text-accent">Go to Hush</a>
		{/if}
	{:else if phase === 'declined'}
		<h1 class="mt-4 text-2xl font-bold">No problem</h1>
		<p class="mt-3 text-soft">
			This link is for {preview?.slot}. If it reached you by mistake, let {preview?.organizer ||
				'the person who sent it'} know.
		</p>
		<a href="/" class="mt-8 text-accent">Go to Hush</a>
	{:else if preview}
		<h1 class="mt-4 text-3xl font-bold tracking-tight">{preview.exchange}</h1>
		<p class="mt-2 text-soft">
			{#if preview.organizer}Organized by {preview.organizer}{/if}{#if preview.organizer && dateText}&ensp;·&ensp;{/if}{dateText}
		</p>

		<div class="mt-auto flex flex-col gap-3 pt-12">
			<p class="text-lg">
				You’re joining as <strong>{preview.slot}</strong>.
			</p>
			{#if !signedIn}
				<p class="text-sm text-soft">Sign in first, then you can join.</p>
				<button
					type="button"
					class="rounded-full bg-accent py-3 font-semibold text-white"
					onclick={signIn}
				>
					Sign in to join
				</button>
			{:else}
				<p class="text-sm text-soft">Is that you?</p>
				<button
					type="button"
					disabled={phase === 'joining'}
					class="rounded-full bg-accent py-3 font-semibold text-white disabled:opacity-60"
					onclick={yes}
				>
					{phase === 'joining' ? 'Joining…' : `Yes, I’m ${preview.slot}`}
				</button>
				<button
					type="button"
					disabled={phase === 'joining'}
					class="rounded-full border border-line bg-white py-3 font-semibold"
					onclick={no}
				>
					No, that’s not me
				</button>
			{/if}
		</div>
	{/if}
</main>
