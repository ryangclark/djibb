<script>
	/** @type {{ title: string, children: import('svelte').Snippet }} */
	let { title, children } = $props();
</script>

<section
	class="mx-3 mt-4 flex flex-col items-center rounded-card border-2 border-dashed border-line px-6 py-10 text-center"
>
	<h2 class="text-xl font-extrabold">{title}</h2>
	<p class="mt-2 max-w-xs text-[15px] font-medium text-soft">{@render children()}</p>
</section>
