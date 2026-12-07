<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import Button from '$lib/components/ui/Button.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';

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

	/** @type {Sheet | undefined} */
	let sheet = $state();
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	let name = $state('');
	/** @type {string | null} */
	let error = $state(null);
	/** @type {string | null} */
	let added = $state(null);
	let saving = $state(false);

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
</script>

<Sheet bind:this={sheet} title="Add people" {onclose} onsubmit={add} busy={saving}>
	<label class="flex flex-col gap-1 text-[13px] font-bold">
		Their name, as everyone here calls them
		<!-- svelte-ignore a11y_autofocus -->
		<input
			bind:this={input}
			bind:value={name}
			autofocus
			maxlength={TEXT_LIMITS.item.name}
			autocomplete="off"
			placeholder="Grandma"
			class="field"
		/>
	</label>

	{#if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{:else if added}
		<p class="text-sm font-medium text-soft" role="status">Added {added}. Add another?</p>
	{/if}

	<div class="flex gap-3">
		<Button
			variant="outline"
			class="flex-1"
			disabled={saving}
			onclick={() => sheet?.close()}>Done</Button
		>
		<Button type="submit" class="flex-1" disabled={saving}>Add</Button>
	</div>
</Sheet>
