<script>
	import { TEXT_LIMITS } from '@djibb/protocol/list';
	import Button from '$lib/components/ui/Button.svelte';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { readTyped } from '$lib/giving/grid.js';

	/**
	 * Type gifts for one person (GH #226), one after another: Enter adds it
	 * and the line is ready for the next. "Hat?" is one you're not sure about.
	 * Someone you added yourself can be removed here too. The person's page
	 * takes this over when it's built.
	 *
	 * @type {{
	 *   person: string,
	 *   hasList: boolean,
	 *   onadd: (gift: { name: string, sure: boolean }) => Promise<string | null>,
	 *   onremove?: () => void,
	 *   onclose: () => void
	 * }} `onadd` answers with what went wrong, or `null`.
	 */
	let { person, hasList, onadd, onremove, onclose } = $props();

	const errorId = $props.id();
	/** @type {Sheet | undefined} */
	let sheet = $state();
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	let typed = $state('');
	let error = $state(/** @type {string | null} */ (null));
	let added = $state(/** @type {string | null} */ (null));

	/** @param {SubmitEvent} event */
	async function add(event) {
		event.preventDefault();
		input?.focus();
		const gift = readTyped(typed);
		if (!gift.name) {
			error = 'Type what it is.';
			return;
		}
		const was = typed.trim();
		typed = '';
		error = null;
		added = was;
		// It shows in the grid at once; the next can be typed while it saves.
		const wrong = await onadd(gift);
		if (!wrong) return;
		error = wrong;
		added = null;
		typed ||= was;
	}
</script>

<Sheet bind:this={sheet} title="For {person}" {onclose} onsubmit={add}>
	<label class="flex flex-col gap-1 text-[13px] font-bold">
		{hasList ? 'A gift that isn’t on their list' : 'What are you giving?'}
		<!-- svelte-ignore a11y_autofocus -->
		<input
			bind:this={input}
			bind:value={typed}
			autofocus
			maxlength={TEXT_LIMITS.item.name}
			autocomplete="off"
			enterkeyhint="enter"
			placeholder="Wool socks"
			class="field"
			aria-invalid={Boolean(error)}
			aria-describedby={errorId}
		/>
	</label>
	<div id={errorId}>
		{#if error}
			<p class="text-sm font-semibold text-warn" role="alert">{error}</p>
		{:else}
			<p class="text-sm font-medium text-soft" role="status">
				{added
					? `Added “${added}”. Add another?`
					: 'Not sure yet? End it with a “?”. Only you see this.'}
			</p>
		{/if}
	</div>
	<div class="flex gap-3">
		<Button variant="outline" class="flex-1" onclick={() => sheet?.close()}
			>Done</Button
		>
		<Button type="submit" class="flex-1">Add</Button>
	</div>
	{#if onremove}
		<Button
			variant="outline"
			size="sm"
			tone="warn"
			class="self-center"
			onclick={onremove}>Remove {person}</Button
		>
	{/if}
</Sheet>
