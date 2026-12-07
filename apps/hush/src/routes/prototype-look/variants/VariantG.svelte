<script>
	// PROTOTYPE (GH #200, round 2) · G/H, C softened onto green: the cells
	// token and the indexed, gridded structure stay; mixed case, rounded
	// corners, a warm accent. Space Grotesk (OFL) for text; IBM Plex Mono
	// (OFL) only for the token, numbers and P-02 indexes.
	// tone="forest" is G (deep bottle green), tone="sage" is H (light sage).
	import '@fontsource-variable/space-grotesk';
	import '@fontsource/ibm-plex-mono/400.css';
	import '@fontsource/ibm-plex-mono/500.css';
	import '@fontsource/ibm-plex-mono/600.css';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconUserPlus from '@tabler/icons-svelte/icons/user-plus';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconLock from '@tabler/icons-svelte/icons/lock';
	import IconX from '@tabler/icons-svelte/icons/x';
	import { exchange, bigPeople, myList, longList, sheetItem, meta } from '../fixtures.js';

	/** @type {{ solo?: boolean, tone?: 'forest' | 'sage' }} */
	let { solo = false, tone = 'forest' } = $props();

	let takenOpen = $state(false);

	const tabs = ['Exchanges', 'Giving', 'My List', 'Inbox'];
	const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
</script>

{#snippet token()}
	<span class="token" aria-label="Exchange {exchange.code}">
		<span class="cells" aria-hidden="true">
			{#each exchange.cells as on, i (i)}<i class={on ? 'on' : ''}></i>{/each}
		</span>
		<span class="mono">{exchange.code}</span>
	</span>
{/snippet}

{#snippet tabbar(/** @type {string} */ current)}
	<nav class="tabbar" aria-label="Main">
		{#each tabs as label, i (label)}
			<span class={['tab', label === current && 'on']}>
				<span class="mono ix">{pad(i + 1)}</span>
				{label}
			</span>
		{/each}
	</nav>
{/snippet}

{#snippet theirListScreen()}
	<section class="screen long" aria-label="Their list">
		<header class="head">
			<div class="topline">
				<span class="back"><IconChevronLeft size={20} stroke={1.75} aria-hidden="true" /></span>
				{@render token()}
			</div>
			<p class="kicker"><span class="mono">P-02</span> · Their list</p>
			<h1>{longList.person}</h1>
		</header>
		<div class="scroll">
			<p class="kept"><IconLock size={15} stroke={1.75} aria-hidden="true" /> Grandma can’t see claims. Kept by hush.</p>
			<p class="label">Still wanted <span class="mono">{pad(longList.wanted.length)}</span></p>
			<ul class="rows" aria-label="Their list">
				{#each longList.wanted as item, i (item.id)}
					<li class="row">
						<span class="mono ix">{pad(i + 1)}</span>
						<span class="body">
							<span class="name">{item.name}</span>
							{#if meta(item, 'as many as they like')}
								<span class="meta">{meta(item, 'as many as they like')}</span>
							{/if}
						</span>
						<button type="button" class="claim">Claim</button>
					</li>
				{/each}
			</ul>
			<button
				type="button"
				class="fold"
				aria-expanded={takenOpen}
				onclick={() => (takenOpen = !takenOpen)}
			>
				<span>Taken <span class="mono">({longList.taken.length})</span></span>
				<IconChevronDown size={16} stroke={1.75} aria-hidden="true" />
			</button>
			{#if takenOpen}
				<ul class="rows">
					{#each longList.taken as item, i (item.id)}
						<li class="row taken">
							<span class="mono ix">{pad(i + 17)}</span>
							<span class="body"><span class="name">{item.name}</span></span>
						</li>
					{/each}
				</ul>
			{/if}
			<div class="spacer"></div>
		</div>
		{@render tabbar('Exchanges')}
	</section>
{/snippet}

<div class={['vg', tone, solo && 'solo']}>
	{#if solo}
		{@render theirListScreen()}
	{:else}
		<p class="proto-note">
			{tone === 'forest' ? 'G · Cells on forest green' : 'H · Cells on sage'} — Space Grotesk + IBM Plex Mono (token, numbers only)
		</p>
		<div class="screens">
			<!-- 1. My List -->
			<section class="screen" aria-label="My List">
				<header class="head">
					<p class="kicker">Wishlist · <span class="mono">{pad(myList.length)}</span> items</p>
					<h1>My List</h1>
				</header>
				<ul class="rows">
					{#each myList as item, i (item.id)}
						<li class={['row', item.received && 'taken']}>
							<span class="mono ix">{pad(i + 1)}</span>
							<span class="body">
								<span class="name">{item.name}</span>
								<span class="meta">{#if item.received}Received · {/if}{meta(item)}</span>
							</span>
						</li>
					{/each}
				</ul>
				<div class="thumb">
					<button type="button" class="btn primary wide">
						<IconPlus size={18} stroke={2} aria-hidden="true" /> Add something
					</button>
				</div>
				{@render tabbar('My List')}
			</section>

			<!-- 2. Exchange, 12 people -->
			<section class="screen long" aria-label="Exchange">
				<header class="head">
					<div class="topline">
						<span class="back"><IconChevronLeft size={20} stroke={1.75} aria-hidden="true" /></span>
						{@render token()}
					</div>
					<h1>{exchange.name}</h1>
					<dl class="facts">
						<div><dt>Date</dt><dd>{exchange.shortDate}</dd></div>
						<div><dt>Mode</dt><dd>Names drawn</dd></div>
						<div><dt>You</dt><dd>Organizer</dd></div>
					</dl>
				</header>
				<p class="label">People <span class="mono">{pad(bigPeople.length)}</span></p>
				<ul class="grid">
					{#each bigPeople as p, i (p.id)}
						<li class={['cell', p.you && 'you', !p.shared && 'empty']}>
							<span class="mono ix">P-{pad(i + 1)}</span>
							<span class="pname">{p.name}</span>
							<span class="pnote">{p.note}</span>
						</li>
					{/each}
				</ul>
				<div class="spacer"></div>
				<div class="actionbar">
					<span class="meta"><span class="mono">10/12</span> joined</span>
					<div class="actions">
						<button type="button" class="btn ghost icon" aria-label="Add people">
							<IconUserPlus size={18} stroke={1.75} aria-hidden="true" />
						</button>
						<button type="button" class="btn primary">Share my list</button>
					</div>
				</div>
				{@render tabbar('Exchanges')}
			</section>

			<!-- 3. Their list, 20 items -->
			{@render theirListScreen()}

			<!-- 4. Sheet + toast -->
			<section class="screen" aria-label="Item sheet">
				<header class="head">
					<div class="topline">
						<span class="back"><IconChevronLeft size={20} stroke={1.75} aria-hidden="true" /></span>
						{@render token()}
					</div>
					<h1>{longList.person}</h1>
				</header>
				<ul class="rows">
					{#each longList.wanted.slice(0, 7) as item, i (item.id)}
						<li class="row"><span class="mono ix">{pad(i + 1)}</span><span class="body"><span class="name">{item.name}</span></span></li>
					{/each}
				</ul>
				<div class="scrim"></div>
				<div class="sheet" role="dialog" aria-label={sheetItem.name}>
					<div class="toast" role="status">
						<span>Claimed. Only you can see that.</span>
						<button type="button">Undo</button>
					</div>
					<div class="sheet-top">
						{@render token()}
						<IconX size={18} stroke={1.75} aria-hidden="true" />
					</div>
					<p class="kicker"><span class="mono">01</span> · For Grandma</p>
					<h2>{sheetItem.name}</h2>
					<dl class="facts boxed">
						<div><dt>Price</dt><dd class="mono">{sheetItem.price}</dd></div>
						<div><dt>Wants</dt><dd class="mono">01</dd></div>
						<div><dt>Taken</dt><dd>Not yet</dd></div>
					</dl>
					<p class="notes">{sheetItem.notes}</p>
					<span class="link"><IconExternalLink size={15} stroke={1.75} aria-hidden="true" /> {sheetItem.link}</span>
					<button type="button" class="btn primary wide tall">Claim</button>
				</div>
			</section>
		</div>
	{/if}
</div>

<style>
	.vg.forest {
		--ground: #133528;
		--panel: #1a4434;
		--line: #2d5c48;
		--text: #f3f1e7; /* 11.8:1 on ground, 9.7:1 on panel */
		--soft: #b9ccbf; /* 7.9:1 on ground, 6.5:1 on panel */
		--accent: #f4b183; /* apricot, 6:1 on panel */
		--on-accent: #2a1608;
		--tok: #f2dfa6; /* token, 10.3:1 on ground */
		--you: #f2dfa6;
		--grid: rgb(243 241 231 / 0.035);
		--scrim: rgb(6 20 14 / 0.65);
		--outer: #0c241b;
		--note: #cfe0d4;
	}
	.vg.sage {
		--ground: #e3ebe1;
		--panel: #f6f9f4;
		--line: #c8d5c6;
		--text: #1b2a22; /* 12.3:1 on ground */
		--soft: #4a5c52; /* 5.9:1 on ground, 6.7:1 on panel */
		--accent: #a8442a; /* terracotta, 4.9:1 on ground, 5.6:1 on panel */
		--on-accent: #fff7f0;
		--tok: #24553f; /* token, 7:1 on ground */
		--you: #24553f;
		--grid: rgb(27 42 34 / 0.045);
		--scrim: rgb(27 42 34 / 0.45);
		--outer: #cfdacd;
		--note: #2e3d35;
	}
	.vg {
		background: var(--outer);
		color: var(--text);
		font-family: 'Space Grotesk Variable', system-ui, sans-serif;
		font-size: 16px;
		line-height: 1.35;
		padding: 8px 0 24px;
	}
	.vg.solo {
		padding: 0;
	}
	.mono {
		font-family: 'IBM Plex Mono', ui-monospace, monospace;
	}
	.proto-note {
		font: 12px ui-monospace, monospace;
		color: var(--note);
		text-align: center;
		margin: 4px 0 10px;
	}
	.screens {
		display: flex;
		flex-wrap: wrap;
		gap: 20px;
		justify-content: center;
		align-items: flex-start;
	}
	.screen {
		position: relative;
		width: min(100%, 390px);
		height: 780px;
		overflow: hidden;
		background-color: var(--ground);
		background-image:
			linear-gradient(var(--grid) 1px, transparent 1px),
			linear-gradient(90deg, var(--grid) 1px, transparent 1px);
		background-size: 24px 24px;
		display: flex;
		flex-direction: column;
	}
	.screen.long {
		height: auto;
		min-height: 780px;
	}
	.solo .screen.long {
		width: 100%;
		max-width: 480px;
		margin: 0 auto;
		height: 100svh;
		min-height: 0;
	}
	.scroll {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.solo .scroll {
		overflow-y: auto;
		min-height: 0;
	}
	.scroll > :not(.spacer) {
		flex-shrink: 0;
	}
	@media (min-width: 840px) {
		.screens .screen {
			border-radius: 24px;
		}
	}
	.spacer {
		flex: 1;
		min-height: 16px;
	}
	.head {
		flex: none;
		padding: 18px 18px 14px;
	}
	.topline {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 12px;
	}
	.back {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 10px;
		border: 1px solid var(--line);
		color: var(--soft);
	}
	.kicker {
		margin: 0 0 4px;
		font-size: 13px;
		color: var(--soft);
	}
	h1 {
		margin: 0;
		font-size: 27px;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.1;
	}
	.token {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 4px 10px 4px 5px;
		border: 1.5px solid var(--tok);
		border-radius: 10px;
		color: var(--tok);
		font-size: 12px;
		font-weight: 500;
		letter-spacing: 0.06em;
	}
	.cells {
		display: grid;
		grid-template-columns: repeat(4, 5px);
		gap: 1.5px;
		padding: 3px;
		border-radius: 5px;
		background: rgb(127 127 127 / 0.12);
	}
	.cells i {
		width: 5px;
		height: 5px;
		border-radius: 1.5px;
		background: color-mix(in srgb, var(--tok) 22%, transparent);
	}
	.cells i.on {
		background: var(--tok);
	}
	.facts {
		display: flex;
		gap: 20px;
		margin: 12px 0 0;
		font-size: 14px;
	}
	.facts dt {
		color: var(--soft);
		font-size: 12px;
	}
	.facts dd {
		margin: 1px 0 0;
		font-weight: 500;
	}
	.facts.boxed {
		margin: 0;
		padding: 10px 12px;
		border-radius: 12px;
		background: var(--ground);
	}
	.label {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin: 14px 18px 8px;
		font-size: 14px;
		font-weight: 600;
	}
	.label .mono {
		font-size: 12px;
		color: var(--soft);
	}
	.kept {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0 12px;
		padding: 8px 12px;
		border-radius: 12px;
		background: var(--panel);
		border: 1px solid var(--line);
		font-size: 13.5px;
		color: var(--soft);
	}
	.rows {
		list-style: none;
		margin: 0 12px;
		padding: 0;
		background: var(--panel);
		border: 1px solid var(--line);
		border-radius: 16px;
		overflow: hidden;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 12px 10px 14px;
	}
	.row + .row {
		border-top: 1px solid var(--line);
	}
	.ix {
		font-size: 12px;
		color: var(--accent);
		align-self: flex-start;
		padding-top: 3px;
		flex: none;
	}
	.body {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name {
		font-size: 16px;
		font-weight: 500;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.meta {
		font-size: 13.5px;
		color: var(--soft);
	}
	.row.taken .name {
		color: var(--soft);
		text-decoration: line-through;
	}
	.claim {
		flex: none;
		padding: 6px 12px;
		border-radius: 10px;
		border: 1.5px solid var(--accent);
		background: transparent;
		color: var(--accent);
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		cursor: pointer;
	}
	.fold {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin: 10px 12px 0;
		padding: 11px 14px;
		border-radius: 14px;
		border: 1px dashed var(--line);
		background: transparent;
		color: var(--soft);
		font: inherit;
		font-size: 14px;
		cursor: pointer;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 12px;
		font: inherit;
		font-size: 15px;
		font-weight: 600;
		padding: 11px 16px;
		border: 1.5px solid transparent;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--accent);
		color: var(--on-accent);
	}
	.btn.ghost {
		background: transparent;
		color: var(--text);
		border-color: var(--line);
	}
	.btn.icon {
		padding: 10px;
	}
	.btn.wide {
		width: 100%;
	}
	.btn.tall {
		padding: 14px;
		font-size: 16px;
	}
	.thumb {
		margin-top: auto;
		padding: 12px 14px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0 12px;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
	}
	.cell {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
		min-height: 84px;
		padding: 9px 10px 10px;
		border-radius: 14px;
		background: var(--panel);
		border: 1px solid var(--line);
	}
	.cell .ix {
		padding: 0;
		font-size: 11px;
	}
	.cell.you {
		background: transparent;
		border: 1.5px solid var(--you);
	}
	.cell.you .ix {
		color: var(--you);
	}
	.pname {
		margin-top: auto;
		font-size: 15px;
		font-weight: 600;
		line-height: 1.15;
		overflow-wrap: anywhere;
	}
	.pnote {
		font-size: 12px;
		color: var(--soft);
	}
	.cell.empty .pname {
		color: var(--soft);
	}
	.actionbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 14px;
	}
	.actions {
		display: flex;
		gap: 8px;
	}
	.tabbar {
		flex: none;
		display: flex;
		margin: 0 10px 12px;
		padding: 4px;
		border-radius: 18px;
		background: var(--panel);
		border: 1px solid var(--line);
	}
	.list + .thumb {
		margin-top: auto;
	}
	.tab {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1px;
		padding: 6px 0 7px;
		border-radius: 14px;
		font-size: 11.5px;
		color: var(--soft);
	}
	.tab .ix {
		align-self: center;
		padding: 0;
		font-size: 13px;
		font-weight: 600;
		color: inherit;
	}
	.tab.on {
		background: var(--accent);
		color: var(--on-accent);
		font-weight: 600;
	}
	.scrim {
		position: absolute;
		inset: 0;
		background: var(--scrim);
	}
	.sheet {
		position: absolute;
		left: 8px;
		right: 8px;
		bottom: 8px;
		padding: 14px 16px 16px;
		border-radius: 22px;
		background: var(--panel);
		border: 1px solid var(--line);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.sheet-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		color: var(--soft);
	}
	.sheet .kicker {
		margin: 4px 0 0;
	}
	.sheet h2 {
		margin: 0;
		font-size: 23px;
		font-weight: 600;
		line-height: 1.15;
	}
	.notes {
		margin: 0;
		font-size: 15px;
	}
	.link {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		color: var(--text);
		text-decoration: underline;
		text-decoration-color: var(--accent);
		text-underline-offset: 3px;
		font-size: 15px;
	}
	.toast {
		position: absolute;
		left: 0;
		right: 0;
		top: -62px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 11px 12px 11px 16px;
		border-radius: 14px;
		background: var(--text);
		color: var(--ground);
		font-size: 14px;
		font-weight: 500;
	}
	.toast button {
		background: var(--accent);
		color: var(--on-accent);
		border: 0;
		border-radius: 8px;
		padding: 5px 12px;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
