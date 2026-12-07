<script>
	import IconX from '@tabler/icons-svelte/icons/x';

	/**
	 * The bottom sheet (look E, GH #200): a modal `<dialog>` that opens as
	 * soon as it mounts, as a white card floating just off the bottom edge.
	 * Tapping outside, Escape and the ✕ close it, unless `busy` (a save in
	 * flight, whose answer the sheet must stay open to show).
	 *
	 * With `onsubmit` the body is a `<form>`. Call `close()` (via
	 * `bind:this`) to close it from inside, e.g. after a save.
	 *
	 * @type {{
	 *   title: string,
	 *   onclose: () => void,
	 *   onsubmit?: (event: SubmitEvent) => void,
	 *   busy?: boolean,
	 *   children: import('svelte').Snippet
	 * }}
	 */
	let { title, onclose, onsubmit, busy = false, children } = $props();

	const titleId = $props.id();

	/** @type {HTMLDialogElement | undefined} */
	let dialog = $state();

	/** Open as a modal as soon as it's in the page. @param {HTMLDialogElement} node */
	const openModal = (node) => node.showModal();

	export function close() {
		dialog?.close();
	}

	function dismiss() {
		if (!busy) close();
	}

	/** @param {Event} event Escape key. */
	function onCancel(event) {
		if (busy) event.preventDefault();
	}

	/** @param {MouseEvent} event */
	function onBackdrop(event) {
		if (event.target === dialog) dismiss();
	}

	const body = 'flex flex-col gap-3 p-5';
</script>

{#snippet content()}
	<header class="flex items-start justify-between gap-3">
		<h2 id={titleId} class="text-2xl leading-tight font-extrabold">{title}</h2>
		<button
			type="button"
			class="grid size-9 flex-none place-items-center rounded-full edge-bold bg-card disabled:opacity-60"
			aria-label="Close"
			disabled={busy}
			onclick={dismiss}
		>
			<IconX size={18} stroke={2.5} aria-hidden="true" />
		</button>
	</header>
	{@render children()}
{/snippet}

<dialog
	bind:this={dialog}
	{@attach openModal}
	{onclose}
	oncancel={onCancel}
	onclick={onBackdrop}
	aria-labelledby={titleId}
	class="mx-auto mt-auto mb-[calc(0.625rem+env(safe-area-inset-bottom))] max-h-[90svh] w-[calc(100%-1.25rem)] max-w-md rounded-sheet edge-chunky bg-card p-0 text-ink shadow-pop-xl backdrop:bg-ink/45"
>
	{#if onsubmit}
		<form {onsubmit} class={body}>{@render content()}</form>
	{:else}
		<div class={body}>{@render content()}</div>
	{/if}
</dialog>
