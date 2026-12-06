<script>
	import IconBrandGoogle from '@tabler/icons-svelte/icons/brand-google';
	import { apiOrigin } from '$lib/config';
	import { beginConnect, googleConnectUrl } from '$lib/auth/ceremony.js';
	import { localStore } from '$lib/auth/browser.js';
	import { requestMagicLink, TooManyRequestsError } from '$lib/api/connect.js';

	/**
	 * Sign-in per GH #86: Google first and large, an emailed link second,
	 * and the "shared device" checkbox from GH #124 (off by default).
	 *
	 * @type {{ returnTo?: string, sharedDevice?: boolean }}
	 */
	let { returnTo = '/', sharedDevice = $bindable(false) } = $props();

	let email = $state('');
	/** @type {'idle' | 'sending' | 'sent' | 'error'} */
	let emailState = $state('idle');
	let errorText = $state('');
	let googleStarting = $state(false);

	async function continueWithGoogle() {
		googleStarting = true;
		try {
			const { challenge } = await beginConnect({ storage: localStore, sharedDevice, returnTo });
			window.location.assign(googleConnectUrl(apiOrigin, challenge));
		} catch (err) {
			console.error("Couldn't start Google sign-in", err);
			googleStarting = false;
		}
	}

	// Coming back from Google restores this page from the back-forward
	// cache with the button still disabled; re-enable it.
	/** @param {PageTransitionEvent} event */
	function onPageShow(event) {
		if (event.persisted) googleStarting = false;
	}

	/** @param {SubmitEvent} event */
	async function emailMeALink(event) {
		event.preventDefault();
		emailState = 'sending';
		try {
			const { challenge } = await beginConnect({ storage: localStore, sharedDevice, returnTo });
			await requestMagicLink({ email: email.trim(), challenge });
			emailState = 'sent';
		} catch (err) {
			emailState = 'error';
			errorText =
				err instanceof TooManyRequestsError
					? `Too many tries. Please wait ${Math.ceil(err.retryAfterSeconds / 60)} min and try again.`
					: 'Something went wrong sending the link. Please try again.';
		}
	}
</script>

<svelte:window onpageshow={onPageShow} />

<div class="flex flex-col gap-4">
	<p class="rounded-lg bg-accent-wash px-3 py-2 text-sm text-accent">
		You’ll see “djibb” next. It keeps Hush’s lists; tap Connect there to finish signing in.
	</p>

	<button
		type="button"
		class="flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3.5 text-base font-semibold text-white disabled:opacity-60"
		onclick={continueWithGoogle}
		disabled={googleStarting}
	>
		<IconBrandGoogle size={20} stroke={2} aria-hidden="true" />
		Continue with Google
	</button>

	<div class="flex items-center gap-3 text-xs text-soft">
		<span class="h-px flex-1 bg-line"></span>or<span class="h-px flex-1 bg-line"></span>
	</div>

	{#if emailState === 'sent'}
		<div class="rounded-xl border border-line bg-white p-4 text-sm" role="status">
			<p class="font-semibold">Check your email</p>
			<p class="mt-1 text-soft">
				We sent a sign-in link to {email}. Open it on this device, in this browser.
			</p>
			<button type="button" class="mt-2 text-accent" onclick={() => (emailState = 'idle')}>
				Use a different email
			</button>
		</div>
	{:else}
		<form class="flex flex-col gap-2" onsubmit={emailMeALink}>
			<label for="email" class="text-sm text-soft">Your email</label>
			<input
				id="email"
				type="email"
				autocomplete="email"
				required
				bind:value={email}
				class="rounded-xl border border-line bg-white px-3 py-3 text-base"
			/>
			<button
				type="submit"
				class="rounded-xl border border-accent px-4 py-3 font-semibold text-accent disabled:opacity-60"
				disabled={emailState === 'sending'}
			>
				{emailState === 'sending' ? 'Sending…' : 'Email me a link'}
			</button>
			{#if emailState === 'error'}
				<p class="text-sm text-warn" role="alert">{errorText}</p>
			{/if}
		</form>
	{/if}

	<label class="flex items-start gap-3 rounded-xl border border-line bg-white p-3 text-sm">
		<input type="checkbox" bind:checked={sharedDevice} class="mt-0.5 size-4 accent-accent" />
		<span>
			<span class="font-medium">This is a shared device</span>
			<span class="block text-soft">Sign out when the browser closes, and leave nothing behind.</span>
		</span>
	</label>
</div>
