<script>
	import IconBrandGoogle from '@tabler/icons-svelte/icons/brand-google';
	import Button from '$lib/components/ui/Button.svelte';
	import Note from '$lib/components/ui/Note.svelte';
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
	<Note>
		You’ll see “djibb” next. It keeps Hush’s lists; tap Connect there to finish signing in.
	</Note>

	<Button size="lg" wide onclick={continueWithGoogle} disabled={googleStarting}>
		<IconBrandGoogle size={20} stroke={2.25} aria-hidden="true" />
		Continue with Google
	</Button>

	<div class="flex items-center gap-3 text-sm font-semibold text-soft">
		<span class="h-0.5 flex-1 rounded-full bg-line"></span>or<span
			class="h-0.5 flex-1 rounded-full bg-line"
		></span>
	</div>

	{#if emailState === 'sent'}
		<div class="rounded-card edge-bold bg-card p-4 text-[15px]" role="status">
			<p class="text-lg font-extrabold">Check your email</p>
			<p class="mt-1 font-medium text-soft">
				We sent a sign-in link to {email}. Open it on this device, in this browser.
			</p>
			<button
				type="button"
				class="mt-2 font-bold underline underline-offset-2"
				onclick={() => (emailState = 'idle')}
			>
				Use a different email
			</button>
		</div>
	{:else}
		<form class="flex flex-col gap-2" onsubmit={emailMeALink}>
			<label for="email" class="text-[13px] font-bold">Your email</label>
			<input
				id="email"
				type="email"
				autocomplete="email"
				required
				bind:value={email}
				class="field py-3"
			/>
			<Button type="submit" variant="outline" wide disabled={emailState === 'sending'}>
				{emailState === 'sending' ? 'Sending…' : 'Email me a link'}
			</Button>
			{#if emailState === 'error'}
				<p class="text-sm font-semibold text-warn" role="alert">{errorText}</p>
			{/if}
		</form>
	{/if}

	<label
		class="flex items-start gap-3 rounded-card border-[1.5px] border-line bg-card p-3.5 text-[15px]"
	>
		<input type="checkbox" bind:checked={sharedDevice} class="mt-0.5 size-5 accent-ink" />
		<span>
			<span class="font-bold">This is a shared device</span>
			<span class="block font-medium text-soft"
				>Sign out when the browser closes, and leave nothing behind.</span
			>
		</span>
	</label>
</div>
