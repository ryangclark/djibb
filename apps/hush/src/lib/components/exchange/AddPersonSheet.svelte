<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import IconX from '@tabler/icons-svelte/icons/x';

	/**
	 * Add people to an Exchange, one name at a time, as this Exchange calls
	 * them ("Grandma" here, "Linda" elsewhere). Stays open for the next name.
	 *
	 * @type {{
	 *   onadd: (name: string) => Promise<string | null>,
	 *   onclose: () => void
	 * }}
	 */
	let { onadd, onclose } = $props();

	/** @type {HTMLDialogElement | undefined} */
	let dialog = $state();
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	let name = $state('');
	/** @type {string | null} */
	let error = $state(null);
	/** @type {string | null} */
	let added = $state(null);
	let saving = $state(false);

	/** @param {HTMLDialogElement} node */
	const openModal = (node) => node.showModal();

	/** @param {SubmitEvent} event */
	async function add(event) {
		event.preventDefault();
		const trimmed = name.trim();
		if (!trimmed) {
			error = 'Type their name.';
			return;
		}
		saving = true;
		error = await onadd(trimmed);
		saving = false;
		if (!error) {
			added = trimmed;
			name = '';
			input?.focus();
		}
	}

	/** @param {MouseEvent} event */
	function onBackdrop(event) {
		if (event.target === dialog && !saving) dialog?.close();
	}
</script>

<dialog
	bind:this={dialog}
	{@attach openModal}
	{onclose}
	onclick={onBackdrop}
	aria-labelledby="add-person-title"
	class="mx-auto mt-auto mb-0 w-full max-w-md rounded-t-2xl bg-paper p-0 text-ink backdrop:bg-black/40"
>
	<form
		onsubmit={add}
		class="flex flex-col gap-3 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]"
	>
		<div class="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true"></div>
		<header class="flex items-center justify-between">
			<h2 id="add-person-title" class="text-lg font-bold">Add people</h2>
			<button
				type="button"
				class="-m-2 p-2 text-soft"
				aria-label="Close"
				onclick={() => dialog?.close()}
			>
				<IconX size={22} aria-hidden="true" />
			</button>
		</header>

		<label class="flex flex-col gap-1 text-xs text-soft">
			Their name, as everyone here calls them
			<!-- svelte-ignore a11y_autofocus -->
			<input
				bind:this={input}
				bind:value={name}
				autofocus
				maxlength={TEXT_LIMITS.item.name}
				autocomplete="off"
				placeholder="Grandma"
				class="rounded-lg border border-line bg-white px-3 py-2.5 text-base text-ink"
			/>
		</label>

		{#if error}
			<p class="text-sm text-warn" role="alert">{error}</p>
		{:else if added}
			<p class="text-sm text-soft" role="status">Added {added}. Add another?</p>
		{/if}

		<div class="flex gap-3">
			<button
				type="button"
				class="flex-1 rounded-full border border-line bg-white py-3 font-semibold"
				onclick={() => dialog?.close()}
			>
				Done
			</button>
			<button
				type="submit"
				disabled={saving}
				class="flex-1 rounded-full bg-accent py-3 font-semibold text-white disabled:opacity-60"
			>
				Add
			</button>
		</div>
	</form>
</dialog>
