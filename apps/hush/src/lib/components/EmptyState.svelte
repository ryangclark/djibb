<script>
	/** @type {{ title: string, children: import('svelte').Snippet }} */
	let { title, children } = $props();
</script>

<section class="flex flex-col items-center px-8 pt-16 text-center">
	<h2 class="text-lg font-semibold">{title}</h2>
	<p class="mt-2 max-w-xs text-sm text-soft">{@render children()}</p>
</section>
