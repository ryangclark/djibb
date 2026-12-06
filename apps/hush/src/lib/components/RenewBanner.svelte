<script>
	import { page } from '$app/state';
	import { tokenStore } from '$lib/auth/browser.js';
	import { needsRenewal, expiresAt } from '$lib/auth/tokenStore.js';

	/**
	 * Renew early (GH #86): credentials last 90 days and can't be refreshed,
	 * so with fewer than ~21 days left Hush offers one calm tap to re-run the
	 * ceremony. Shown on the tab screens only, never in the middle of an
	 * action. It opens the sign-in choices rather than jumping straight to
	 * Google, because the person may have signed in by email.
	 */
	const credential = tokenStore.read();
	const show = credential !== null && needsRenewal(credential);
	const daysLeft = credential
		? Math.max(1, Math.ceil((expiresAt(credential) - Date.now()) / 86_400_000))
		: 0;
	const href = $derived(
		`/sign-in?${new URLSearchParams({ renew: '1', returnTo: page.url.pathname + page.url.search })}`
	);
</script>

{#if show}
	<a {href} class="block bg-accent-wash px-4 py-2.5 text-sm text-accent">
		<span class="font-semibold">Tap to stay signed in.</span>
		Your sign-in ends in {daysLeft}
		{daysLeft === 1 ? 'day' : 'days'}.
	</a>
{/if}
