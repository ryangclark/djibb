<script>
	// PROTOTYPE (GH #226): "surface the state". The knobs for the open
	// questions and every gift's state, live. Prototype chrome, not design.
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import {
		tracker,
		totals,
		stageOf,
		personName,
		exchangeOf,
		STAGE_LABEL
	} from './tracker.svelte.js';

	/**
	 * `onsplash` and `onhome` (E only) reach its two extra screens; with them
	 * the strip folds to one line, so E can be judged with less above it.
	 *
	 * @type {{ variant: string, onsplash?: () => void, onhome?: () => void }}
	 */
	let { variant, onsplash, onhome } = $props();

	let open = $state(false);
	const folded = $derived(Boolean(onsplash) && !open);
	const t = $derived(totals(tracker.tracked));
</script>

<div class="strip">
	<div class="row">
		{#if onsplash}
			<button type="button" onclick={onsplash}>splash</button>
			<button type="button" onclick={onhome}>exchanges</button>
			<button type="button" onclick={() => (tracker.keep = tracker.keep === 'swipe' ? 'double' : 'swipe')}
				>{tracker.keep} ⇄</button
			>
		{:else}
			<b>PROTOTYPE #226</b>
			<span>v={variant}</span>
		{/if}
		<span>lock: {claimsLock.state.mode}</span>
		<button type="button" onclick={() => (open = !open)}>{open ? 'hide state ▴' : 'state ▾'}</button>
	</div>
	{#if !folded}
	<div class="row knobs">
		<label
			>Maybes
			<select bind:value={tracker.maybes}>
				<option value="planned">count as Planned</option>
				<option value="separate">kept apart</option>
			</select></label
		>
		<label
			>Locked
			<select bind:value={tracker.locked}>
				<option value="hide">hide all</option>
				<option value="stages">stages, no items</option>
			</select></label
		>
		<button type="button" onclick={() => claimsLock.send({ type: 'toggle' })}
			>{claimsLock.showing ? 'lock' : 'unlock'}</button
		>
		<button type="button" onclick={() => tracker.reset()}>reset</button>
	</div>
	<div class="row">
		{t.count} gifts · P{t.by.planned} B{t.by.bought} A{t.by.arrived} W{t.by.wrapped} G{t.by.given}
		· prices: {tracker.prices ? 'on' : 'off'}
	</div>
	<div class="row last">last: {tracker.last}</div>
	{/if}
	{#if open}
		<table>
			<thead
				><tr><th>who</th><th>gift</th><th>kind</th><th>stage</th><th>note</th></tr
				></thead
			>
			<tbody>
				{#each tracker.gifts as g (g.id)}
					<tr>
						<td>{personName(g.person)}{exchangeOf(g.exchange).kind === 'assigned' ? ' (SS)' : ''}</td>
						<td>{g.name}{g.copy ? ` [${g.copy}]` : ''}</td>
						<td>{g.kind}</td>
						<td>{STAGE_LABEL[stageOf(g)]}</td>
						<td>{g.note}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	{/if}
</div>

<style>
	.strip {
		background: #000;
		color: #ff0;
		font: 500 11px/1.35 ui-monospace, Menlo, monospace;
		padding: 6px 10px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
		align-items: center;
	}
	.last {
		color: #fff;
	}
	.knobs {
		margin: 3px 0;
	}
	select,
	button {
		background: #222;
		color: #ff0;
		border: 1px solid #ff0;
		border-radius: 4px;
		font: inherit;
		padding: 1px 4px;
	}
	table {
		margin-top: 6px;
		width: 100%;
		border-collapse: collapse;
		color: #fff;
	}
	th,
	td {
		text-align: left;
		vertical-align: top;
		padding: 1px 4px 1px 0;
		border-top: 1px solid #333;
	}
	th {
		color: #ff0;
	}
</style>
