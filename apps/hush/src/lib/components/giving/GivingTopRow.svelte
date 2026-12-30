<script>
	import IconAdjustments from '@tabler/icons-svelte/icons/adjustments-horizontal';
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';
	import Menu from '$lib/components/ui/Menu.svelte';
	import MenuItem from '$lib/components/ui/MenuItem.svelte';
	import { daysText } from '$lib/exchange/countdown.js';
	import { gridPrefs } from '$lib/giving/gridPrefs.svelte.js';

	/**
	 * The one row above the grid (GH #226): the nearest date, which lists the
	 * others and narrows the grid to one Exchange, and the one menu. With
	 * gifts hidden, nothing here shows or changes who they're for.
	 *
	 * @type {{
	 *   dates: { id: string, name: string, days: number }[],
	 *   hidden: boolean,
	 *   canReorder: boolean,
	 *   onreorder: () => void,
	 *   onaddperson: () => void
	 * }} `dates`: what's still to come, soonest first.
	 */
	let { dates, hidden, canReorder, onreorder, onaddperson } = $props();

	let open = $state(/** @type {'dates' | 'menu' | null} */ (null));
	const next = $derived(dates.find((d) => d.id === gridPrefs.only) ?? dates[0]);

	/** @type {HTMLButtonElement | undefined} */
	let datesButton = $state();
	/** @type {HTMLButtonElement | undefined} */
	let menuButton = $state();

	function close() {
		(open === 'dates' ? datesButton : menuButton)?.focus({
			preventScroll: true
		});
		open = null;
	}
	/** @param {() => void} action */
	const choose = (action) => () => {
		close();
		action();
	};
</script>

<div
	class="sticky top-0 z-[11] flex items-center gap-2 bg-paper px-3 pt-[calc(0.5rem+env(safe-area-inset-top))] pb-2"
>
	<div class="relative min-w-0 flex-1">
		{#if next}
			<button
				bind:this={datesButton}
				type="button"
				class={[
					'flex h-9 max-w-full items-center gap-1 rounded-full text-[15px] font-bold',
					gridPrefs.only === next.id ? 'bg-ink px-3.5 text-sun' : 'px-1'
				]}
				aria-haspopup="menu"
				aria-expanded={open === 'dates'}
				onclick={() => (open = 'dates')}
			>
				<span class="truncate">{next.name}</span>
				<span class="flex-none">· {daysText(next.days)}</span>
				<IconChevronDown size={16} stroke={2.5} class="flex-none" aria-hidden="true" />
			</button>
			{#if open === 'dates'}
				<Menu onclose={close} class="top-10 left-0 w-max max-w-[calc(100vw-1.5rem)] min-w-60">
					{#each dates as d (d.id)}
						<MenuItem
							radio
							checked={gridPrefs.only === d.id}
							onclick={choose(() => (gridPrefs.only = d.id))}
							>{d.name} · {daysText(d.days)}</MenuItem
						>
					{/each}
					<MenuItem
						radio
						checked={gridPrefs.only !== next.id}
						onclick={choose(() => (gridPrefs.only = null))}
						>Every exchange</MenuItem
					>
				</Menu>
			{/if}
		{/if}
	</div>
	<div class="relative flex-none">
		<button
			bind:this={menuButton}
			type="button"
			class="grid size-10 place-items-center rounded-full edge-bold bg-card"
			aria-label="View and options"
			aria-haspopup="menu"
			aria-expanded={open === 'menu'}
			onclick={() => (open = 'menu')}
		>
			<IconAdjustments size={20} stroke={2.25} aria-hidden="true" />
		</button>
		{#if open === 'menu'}
			<Menu onclose={close} class="top-11 right-0 min-w-52">
				<MenuItem
					radio
					checked={gridPrefs.view === 'everyone'}
					onclick={choose(() => (gridPrefs.view = 'everyone'))}>Everyone</MenuItem
				>
				<MenuItem
					radio
					checked={gridPrefs.view === 'stage'}
					onclick={choose(() => (gridPrefs.view = 'stage'))}>By stage</MenuItem
				>
				<MenuItem disabled={hidden || !canReorder} onclick={choose(onreorder)}
					>Reorder</MenuItem
				>
				<MenuItem disabled={hidden} onclick={choose(onaddperson)}
					>Add a person</MenuItem
				>
				<MenuItem
					checked={gridPrefs.prices}
					disabled={hidden}
					onclick={choose(() => (gridPrefs.prices = !gridPrefs.prices))}
					>Prices</MenuItem
				>
				<MenuItem
					checked={gridPrefs.help}
					onclick={choose(() => (gridPrefs.help = !gridPrefs.help))}>Help</MenuItem
				>
			</Menu>
		{/if}
	</div>
</div>
