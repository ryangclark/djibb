<script>
	import IconSettings from '@tabler/icons-svelte/icons/settings';
	import ScreenHeader from '$lib/components/ui/ScreenHeader.svelte';

	/**
	 * A tab screen's header: its colour block, with Settings at the right.
	 *
	 * @type {{ title: string, subtitle?: string, colour?: string }}
	 */
	let { title, subtitle, colour } = $props();
</script>

<ScreenHeader {title} {subtitle} {colour}>
	{#snippet trailing()}
		<a
			href="/settings"
			class="grid size-10 flex-none place-items-center self-start rounded-full edge-bold bg-card"
			aria-label="Settings"
		>
			<IconSettings size={22} stroke={2} aria-hidden="true" />
		</a>
	{/snippet}
</ScreenHeader>
