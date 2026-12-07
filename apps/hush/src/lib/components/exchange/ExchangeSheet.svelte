<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import Button from '$lib/components/ui/Button.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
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

	/** @type {Sheet | undefined} */
	let sheet = $state();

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
		if (!error) sheet?.close();
	}

	const label = 'flex flex-col gap-1 text-[13px] font-bold';
	const radio = 'flex items-center gap-2 text-[15px] font-semibold';
</script>

<Sheet bind:this={sheet} {title} {onclose} onsubmit={save} busy={saving}>
	<label class={label}>
		Name
		<!-- svelte-ignore a11y_autofocus -->
		<input
			bind:value={name}
			required
			autofocus={!start.name}
			maxlength={TEXT_LIMITS.list.name}
			autocomplete="off"
			placeholder="Clark Christmas"
			class="field"
		/>
		<span class="font-medium text-soft"
			>The year comes from the date, so you can reuse the name.</span
		>
	</label>

	<div class="flex gap-3">
		<label class="{label} min-w-0 flex-1">
			Date
			<input bind:value={date} type="date" required class="field min-w-0" />
		</label>
		<label class="{label} min-w-0 flex-1">
			Your name
			<input
				bind:value={organizer}
				maxlength={ORGANIZER_MAX}
				autocomplete="given-name"
				placeholder="Ryan"
				class="field min-w-0"
			/>
		</label>
	</div>

	{#if !more}
		<button
			type="button"
			class="self-start text-sm font-bold underline underline-offset-2"
			onclick={() => (more = true)}
		>
			More options
		</button>
	{:else}
		<label class={label}>
			Time zone
			<select bind:value={timeZone} class="field">
				{#each zones as zone (zone)}
					<option value={zone}>{zone.replaceAll('_', ' ')}</option>
				{/each}
			</select>
		</label>

		<fieldset class="flex flex-col gap-2">
			<legend class="mb-1 text-[13px] font-bold">How giving works</legend>
			<label class={radio}>
				<input
					type="radio"
					name="mode"
					checked={mode === 'open'}
					onchange={() => chooseMode('open')}
					class="size-5 accent-ink"
				/>
				Everyone gives to anyone
			</label>
			<label class={radio}>
				<input
					type="radio"
					name="mode"
					checked={mode === 'assigned'}
					onchange={() => chooseMode('assigned')}
					class="size-5 accent-ink"
				/>
				Draw names (Secret Santa)
			</label>
		</fieldset>

		<fieldset class="flex flex-col gap-2">
			<legend class="mb-1 text-[13px] font-bold">
				When other givers see who’s getting what
			</legend>
			{#each [['now', 'Right away'], ['on the day', 'On the day'], ['never', 'Only if the giver says so']] as [value, text] (value)}
				<label class={radio}>
					<input
						type="radio"
						name="signing"
						checked={signing === value}
						onchange={() => {
							signing = /** @type {any} */ (value);
							signingTouched = true;
						}}
						class="size-5 accent-ink"
					/>
					{text}
				</label>
			{/each}
		</fieldset>
	{/if}

	{#if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{/if}

	<Button type="submit" size="lg" wide class="mt-1" disabled={saving}>
		{saving ? 'Saving…' : submitLabel}
	</Button>
</Sheet>
