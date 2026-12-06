<script>
	import IconSettings from '@tabler/icons-svelte/icons/settings';

	/** @type {{ title: string, subtitle?: string }} */
	let { title, subtitle } = $props();
</script>

<header class="flex items-start justify-between border-b border-line bg-white px-4 py-4">
	<div>
		<h1 class="text-2xl font-bold">{title}</h1>
		{#if subtitle}<p class="text-sm text-soft">{subtitle}</p>{/if}
	</div>
	<a href="/settings" class="-m-2 p-2 text-soft" aria-label="Settings">
		<IconSettings size={24} stroke={1.5} aria-hidden="true" />
	</a>
</header>
