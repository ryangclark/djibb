<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import IconX from '@tabler/icons-svelte/icons/x';
	import {
		defaultSigning,
		formatExchangeSettings,
		ORGANIZER_MAX
	} from '$lib/records/exchangeSettings.js';

	/**
	 * The bottom sheet for starting an Exchange or changing its settings
	 * (S4, GH #125): name, date and your name up front; time zone, how
	 * giving works and when givers show their names behind "More".
	 *
	 * @type {{
	 *   initial: import('$lib/exchange/exchange.js').ExchangeDraft,
	 *   title: string,
	 *   submitLabel: string,
	 *   onsave: (draft: import('$lib/exchange/exchange.js').ExchangeDraft) => Promise<string | null>,
	 *   onclose: () => void
	 * }}
	 */
	let { initial, title, submitLabel, onsave, onclose } = $props();

	/** @type {HTMLDialogElement | undefined} */
	let dialog = $state();

	// A fresh form per open: the parent remounts the sheet each time.
	// svelte-ignore state_referenced_locally
	const start = initial;
	let name = $state(start.name);
	let date = $state(start.settings.date ?? '');
	let organizer = $state(start.settings.organizer);
	let timeZone = $state(start.settings.timeZone ?? browserZone());
	let mode = $state(start.settings.mode);
	let signing = $state(start.settings.signing);
	let signingTouched = $state(false);
	let more = $state(false);

	/** @type {string | null} */
	let error = $state(null);
	let saving = $state(false);

	function browserZone() {
		try {
			return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
		} catch {
			return 'UTC';
		}
	}

	const zones = (() => {
		/** @type {string[]} */
		let all = [];
		try {
			all = /** @type {any} */ (Intl).supportedValuesOf('timeZone');
		} catch {
			all = [];
		}
		return [...new Set([timeZone, ...all])].sort();
	})();

	/** @param {'open' | 'assigned'} next */
	function chooseMode(next) {
		mode = next;
		// Follow the mode's default until the Organizer picks one.
		if (!signingTouched) signing = defaultSigning(next);
	}

	const settings = $derived({
		...start.settings,
		date: date || null,
		timeZone,
		mode,
		signing,
		organizer
	});
	const tooLong = $derived(
		formatExchangeSettings(settings).length > TEXT_LIMITS.list.description
	);

	/** Open as a modal as soon as it's in the page. @param {HTMLDialogElement} node */
	const openModal = (node) => node.showModal();

	/** @param {SubmitEvent} event */
	async function save(event) {
		event.preventDefault();
		if (!name.trim()) {
			error = 'Give it a name.';
			return;
		}
		if (!date) {
			error = 'Pick the day of the occasion.';
			return;
		}
		if (tooLong) {
			error = 'That’s too long. Shorten the notes.';
			return;
		}
		saving = true;
		error = await onsave({ name: name.trim(), settings });
		saving = false;
		if (!error) dialog?.close();
	}

	function dismiss() {
		if (!saving) dialog?.close();
	}

	/** @param {Event} event */
	function onCancel(event) {
		if (saving) event.preventDefault();
	}

	/** @param {MouseEvent} event */
	function onBackdrop(event) {
		if (event.target === dialog) dismiss();
	}

	const field =
		'rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink';
</script>

<dialog
	bind:this={dialog}
	{@attach openModal}
	{onclose}
	oncancel={onCancel}
	onclick={onBackdrop}
	aria-labelledby="exchange-sheet-title"
	class="mx-auto mt-auto mb-0 max-h-[90svh] w-full max-w-md rounded-t-2xl bg-paper p-0 text-ink backdrop:bg-black/40"
>
	<form
		onsubmit={save}
		class="flex flex-col gap-3 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
	>
		<div class="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true"></div>
		<header class="flex items-center justify-between">
			<h2 id="exchange-sheet-title" class="text-lg font-bold">{title}</h2>
			<button
				type="button"
				class="-m-2 p-2 text-soft"
				aria-label="Close"
				disabled={saving}
				onclick={dismiss}
			>
				<IconX size={22} aria-hidden="true" />
			</button>
		</header>

		<label class="flex flex-col gap-1 text-xs text-soft">
			Name
			<!-- svelte-ignore a11y_autofocus -->
			<input
				bind:value={name}
				required
				autofocus={!start.name}
				maxlength={TEXT_LIMITS.list.name}
				autocomplete="off"
				placeholder="Clark Christmas"
				class={field}
			/>
			<span>The year comes from the date, so you can reuse the name.</span>
		</label>

		<div class="flex gap-3">
			<label class="flex flex-1 flex-col gap-1 text-xs text-soft">
				Date
				<input bind:value={date} type="date" required class={field} />
			</label>
			<label class="flex flex-1 flex-col gap-1 text-xs text-soft">
				Your name
				<input
					bind:value={organizer}
					maxlength={ORGANIZER_MAX}
					autocomplete="given-name"
					placeholder="Ryan"
					class={field}
				/>
			</label>
		</div>

		{#if !more}
			<button
				type="button"
				class="self-start text-sm text-accent"
				onclick={() => (more = true)}
			>
				More options
			</button>
		{:else}
			<label class="flex flex-col gap-1 text-xs text-soft">
				Time zone
				<select bind:value={timeZone} class={field}>
					{#each zones as zone (zone)}
						<option value={zone}>{zone.replaceAll('_', ' ')}</option>
					{/each}
				</select>
			</label>

			<fieldset class="flex flex-col gap-2 text-sm">
				<legend class="mb-1 text-xs text-soft">How giving works</legend>
				<label class="flex items-center gap-2">
					<input
						type="radio"
						name="mode"
						checked={mode === 'open'}
						onchange={() => chooseMode('open')}
						class="size-4 accent-accent"
					/>
					Everyone gives to anyone
				</label>
				<label class="flex items-center gap-2">
					<input
						type="radio"
						name="mode"
						checked={mode === 'assigned'}
						onchange={() => chooseMode('assigned')}
						class="size-4 accent-accent"
					/>
					Draw names (Secret Santa)
				</label>
			</fieldset>

			<fieldset class="flex flex-col gap-2 text-sm">
				<legend class="mb-1 text-xs text-soft">
					When other givers see who’s getting what
				</legend>
				{#each [['now', 'Right away'], ['on the day', 'On the day'], ['never', 'Only if the giver says so']] as [value, label] (value)}
					<label class="flex items-center gap-2">
						<input
							type="radio"
							name="signing"
							checked={signing === value}
							onchange={() => {
								signing = /** @type {any} */ (value);
								signingTouched = true;
							}}
							class="size-4 accent-accent"
						/>
						{label}
					</label>
				{/each}
			</fieldset>
		{/if}

		{#if error}
			<p class="text-sm text-warn" role="alert">{error}</p>
		{/if}

		<button
			type="submit"
			disabled={saving}
			class="mt-1 rounded-full bg-accent py-3 font-semibold text-white disabled:opacity-60"
		>
			{saving ? 'Saving…' : submitLabel}
		</button>
	</form>
</dialog>
