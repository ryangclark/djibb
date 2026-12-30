<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import Button from '$lib/components/ui/Button.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';

	/**
	 * Add someone who isn't in an Exchange to your own gift tracker (GH #226).
	 *
	 * @type {{
	 *   onadd: (name: string) => Promise<string | null>,
	 *   onclose: () => void
	 * }} `onadd` answers with what went wrong, or `null`.
	 */
	let { onadd, onclose } = $props();

	let name = $state('');
	let error = $state(/** @type {string | null} */ (null));
	let saving = $state(false);

	/** @param {SubmitEvent} event */
	async function add(event) {
		event.preventDefault();
		if (saving) return;
		if (!name.trim()) {
			error = 'Type their name.';
			return;
		}
		saving = true;
		error = await onadd(name.trim());
		saving = false;
	}
</script>

<Sheet title="Add a person" {onclose} onsubmit={add} busy={saving}>
	<p class="text-[15px] font-medium text-soft">
		For someone who isn’t in an exchange. Only you see them, and they aren’t told.
	</p>
	<label class="flex flex-col gap-1 text-[13px] font-bold">
		Name
		<!-- svelte-ignore a11y_autofocus -->
		<input
			bind:value={name}
			autofocus
			maxlength={TEXT_LIMITS.item.name}
			autocomplete="off"
			class="field"
		/>
	</label>
	{#if error}
		<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
	{/if}
	<Button type="submit" wide disabled={saving}>Add</Button>
</Sheet>
