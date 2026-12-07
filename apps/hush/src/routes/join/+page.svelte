<script>
	import { goto, replaceState } from '$app/navigation';
	import { onMount } from 'svelte';
	import { tokenStore, localStore, sessionStore } from '$lib/auth/browser.js';
	import { isExpired } from '$lib/auth/tokenStore.js';
	import { hushService } from '$lib/service/browser.js';
	import { HushServiceError } from '$lib/service/HushServiceClient.js';
	import Button from '$lib/components/ui/Button.svelte';
	import DateSticker from '$lib/components/ui/DateSticker.svelte';
	import ScreenHeader from '$lib/components/ui/ScreenHeader.svelte';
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

<main class="mx-auto flex min-h-svh max-w-md flex-col pb-10">
	<p class="px-5 pt-5 text-lg font-extrabold tracking-tight">Hush</p>

	{#if phase === 'loading'}
		<p class="mt-8 px-5 font-medium text-soft" role="status">Opening your link…</p>
	{:else if phase === 'refused'}
		<div class="flex flex-col px-5">
			<h1 class="mt-4 text-[28px] leading-tight font-extrabold">
				This link can’t be used
			</h1>
			<p class="mt-3 font-medium text-soft">{message}</p>
			{#if needsSignIn}
				<Button size="lg" wide class="mt-8" onclick={signIn}>Sign in</Button>
			{:else}
				<a href="/" class="mt-8 font-bold underline underline-offset-2">Go to Hush</a>
			{/if}
		</div>
	{:else if phase === 'declined'}
		<div class="flex flex-col px-5">
			<h1 class="mt-4 text-[28px] leading-tight font-extrabold">No problem</h1>
			<p class="mt-3 font-medium text-soft">
				This link is for {preview?.slot}. If it reached you by mistake, let {preview?.organizer ||
					'the person who sent it'} know.
			</p>
			<a href="/" class="mt-8 font-bold underline underline-offset-2">Go to Hush</a>
		</div>
	{:else if preview}
		<!-- The full date is in the line under the name; the sticker is decoration. -->
		<ScreenHeader
			title={preview.exchange}
			subtitle={[preview.organizer && `Organized by ${preview.organizer}`, dateText]
				.filter(Boolean)
				.join(' · ')}
			colour="var(--color-teal)"
		>
			{#snippet trailing()}
				{#if preview?.date}<DateSticker date={preview.date} decorative />{/if}
			{/snippet}
		</ScreenHeader>

		<div class="mt-auto flex flex-col gap-3 px-4 pt-12">
			<p class="text-xl font-semibold">
				You’re joining as <strong class="font-extrabold">{preview.slot}</strong>.
			</p>
			{#if !signedIn}
				<p class="text-sm font-medium text-soft">Sign in first, then you can join.</p>
				<Button size="lg" wide onclick={signIn}>Sign in to join</Button>
			{:else}
				<p class="text-sm font-medium text-soft">Is that you?</p>
				<Button size="lg" wide disabled={phase === 'joining'} onclick={yes}>
					{phase === 'joining' ? 'Joining…' : `Yes, I’m ${preview.slot}`}
				</Button>
				<Button variant="outline" wide disabled={phase === 'joining'} onclick={no}>
					No, that’s not me
				</Button>
			{/if}
		</div>
	{/if}
</main>
