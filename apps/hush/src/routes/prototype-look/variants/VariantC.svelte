<script>
	// PROTOTYPE (GH #200) · C, Cells: crisp, technical, a little noir. Space
	// Grotesk (OFL) for names, IBM Plex Mono (OFL) for meta and labels. Every
	// screen carries the Exchange's cells token (code + 4×4 pattern) so you
	// always know which Exchange you're in, and a fake one would look wrong.
	import '@fontsource-variable/space-grotesk';
	import '@fontsource/ibm-plex-mono/400.css';
	import '@fontsource/ibm-plex-mono/500.css';
	import '@fontsource/ibm-plex-mono/600.css';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconX from '@tabler/icons-svelte/icons/x';
	import { exchange, people, myList, theirList, sheetItem, meta } from '../fixtures.js';

	let takenOpen = $state(false);

	const tabs = ['Exchanges', 'Giving', 'My List', 'Inbox'];
	const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
</script>

{#snippet cells(/** @type {number} */ size)}
	<span class="cells" style="--s:{size}px" aria-hidden="true">
		{#each exchange.cells as on, i (i)}<i class={on ? 'on' : ''}></i>{/each}
	</span>
{/snippet}

{#snippet token()}
	<div class="token" aria-label="Exchange {exchange.code}">
		{@render cells(5)}
		<span>{exchange.code}</span>
		<span class="dim">·</span>
		<span>YOU</span>
	</div>
{/snippet}

{#snippet tabbar(/** @type {string} */ current)}
	<nav class="tabbar" aria-label="Main">
		{#each tabs as label, i (label)}
			<span class={['tab', label === current && 'on']}>
				<span class="ix">{pad(i + 1)}</span>
				{label}
			</span>
		{/each}
	</nav>
{/snippet}

<div class="vc">
	<p class="proto-note">C · Cells — Space Grotesk + IBM Plex Mono, noir, tokens</p>
	<div class="screens">
		<!-- 1. My List -->
		<section class="screen" aria-label="My List">
			<header class="head">
				<div class="kicker">WISHLIST · {myList.length} ITEMS</div>
				<h1>My List</h1>
			</header>
			<ul class="rows">
				{#each myList as item, i (item.id)}
					<li class={['row', item.received && 'received']}>
						<span class="ix">{pad(i + 1)}</span>
						<span class="body">
							<span class="name">{item.name}</span>
							<span class="meta">{#if item.received}RECEIVED · {/if}{meta(item)}</span>
						</span>
					</li>
				{/each}
			</ul>
			<div class="thumb">
				<button type="button" class="btn primary wide">
					<IconPlus size={16} stroke={2} aria-hidden="true" /> Add item
				</button>
			</div>
			{@render tabbar('My List')}
		</section>

		<!-- 2. Exchange -->
		<section class="screen" aria-label="Exchange">
			<header class="head">
				<div class="topline">
					<IconChevronLeft size={20} stroke={1.5} aria-hidden="true" class="back" />
					{@render token()}
				</div>
				<h1>{exchange.name}</h1>
				<dl class="facts">
					<div><dt>DATE</dt><dd>{exchange.shortDate.toUpperCase()}</dd></div>
					<div><dt>MODE</dt><dd>NAMES DRAWN</dd></div>
					<div><dt>ROLE</dt><dd>ORGANIZER</dd></div>
				</dl>
			</header>
			<h2 class="label">PEOPLE <span class="dim">/ 05</span></h2>
			<ul class="grid">
				{#each people as p, i (p.id)}
					<li class={['cell', p.you && 'you', !p.shared && 'empty']}>
						<span class="ix">P-{pad(i + 1)}</span>
						<span class="pname">{p.name}</span>
						<span class="pnote">{p.note}</span>
					</li>
				{/each}
				<li class="cell ghost" aria-hidden="true"><span class="ix">P-06</span><span class="pnote">—</span></li>
			</ul>
			<div class="actionbar">
				<span class="meta">04/05 JOINED</span>
				<div class="actions">
					<button type="button" class="btn ghost" aria-label="Add people">+ ADD</button>
					<button type="button" class="btn primary">Share my list</button>
				</div>
			</div>
			{@render tabbar('Exchanges')}
		</section>

		<!-- 3. Their list -->
		<section class="screen" aria-label="Their list">
			<header class="head">
				<div class="topline">
					<IconChevronLeft size={20} stroke={1.5} aria-hidden="true" class="back" />
					{@render token()}
				</div>
				<div class="kicker">P-02 · THEIR LIST</div>
				<h1>{theirList.person}</h1>
			</header>
			<p class="kept"><span class="lock">■</span> CLAIMS HIDDEN FROM GRANDMA · KEPT BY HUSH</p>
			<ul class="rows">
				{#each theirList.wanted as item, i (item.id)}
					<li class="row">
						<span class="ix">{pad(i + 1)}</span>
						<span class="body">
							<span class="name">{item.name}</span>
							<span class="meta">{meta(item, 'as many as they like')}</span>
						</span>
						<button type="button" class="btn claim">Claim</button>
					</li>
				{/each}
			</ul>
			<button
				type="button"
				class="fold"
				aria-expanded={takenOpen}
				onclick={() => (takenOpen = !takenOpen)}
			>
				<span>[{takenOpen ? '−' : '+'}] TAKEN ({pad(theirList.taken.length)})</span>
			</button>
			{#if takenOpen}
				<ul class="rows">
					{#each theirList.taken as item, i (item.id)}
						<li class="row received">
							<span class="ix">{pad(i + 5)}</span>
							<span class="body"><span class="name">{item.name}</span></span>
						</li>
					{/each}
				</ul>
			{/if}
			{@render tabbar('Exchanges')}
		</section>

		<!-- 4. Sheet + toast -->
		<section class="screen" aria-label="Item sheet">
			<header class="head">
				<div class="topline">
					<IconChevronLeft size={20} stroke={1.5} aria-hidden="true" class="back" />
					{@render token()}
				</div>
				<h1>{theirList.person}</h1>
			</header>
			<ul class="rows">
				{#each theirList.wanted as item, i (item.id)}
					<li class="row"><span class="ix">{pad(i + 1)}</span><span class="name">{item.name}</span></li>
				{/each}
			</ul>
			<div class="scrim"></div>
			<div class="sheet" role="dialog" aria-label={sheetItem.name}>
				<div class="toast" role="status">
					<span>CLAIMED · ONLY YOU CAN SEE</span>
					<button type="button">UNDO</button>
				</div>
				<div class="sheet-top">
					{@render token()}
					<IconX size={18} stroke={1.5} aria-hidden="true" />
				</div>
				<div class="kicker">ITEM 01 · FOR GRANDMA</div>
				<h2>{sheetItem.name}</h2>
				<dl class="facts">
					<div><dt>PRICE</dt><dd>{sheetItem.price}</dd></div>
					<div><dt>WANTS</dt><dd>01</dd></div>
					<div><dt>TAKEN</dt><dd>NO</dd></div>
				</dl>
				<p class="notes">{sheetItem.notes}</p>
				<span class="link"><IconExternalLink size={14} stroke={1.5} aria-hidden="true" /> {sheetItem.link}</span>
				<button type="button" class="btn primary wide tall">Claim</button>
			</div>
		</section>
	</div>
</div>

<style>
	.vc {
		--bg: #0b0d10;
		--panel: #12161b;
		--line: #26303a;
		--text: #e8ecf1;
		--soft: #97a2af; /* 7:1 on panel */
		--amber: #ffb547; /* 11:1 on panel */
		--cyan: #74e0ec;
		background: #050607;
		color: var(--text);
		font-family: 'Space Grotesk Variable', system-ui, sans-serif;
		font-size: 16px;
		line-height: 1.35;
		padding: 8px 0 24px;
	}
	.proto-note {
		font: 12px 'IBM Plex Mono', ui-monospace, monospace;
		color: #b8c0ca;
		text-align: center;
		margin: 4px 0 10px;
	}
	.screens {
		display: flex;
		flex-wrap: wrap;
		gap: 20px;
		justify-content: center;
	}
	.screen {
		position: relative;
		width: min(100%, 390px);
		height: 780px;
		overflow: hidden;
		background: var(--bg);
		background-image:
			linear-gradient(var(--panel) 1px, transparent 1px),
			linear-gradient(90deg, var(--panel) 1px, transparent 1px);
		background-size: 24px 24px;
		display: flex;
		flex-direction: column;
	}
	@media (min-width: 840px) {
		.screen {
			outline: 1px solid var(--line);
		}
	}
	.head {
		padding: 18px 18px 14px;
		border-bottom: 1px solid var(--line);
		background: var(--bg);
	}
	.topline {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 12px;
	}
	.topline :global(.back) {
		color: var(--soft);
	}
	.mono,
	.kicker,
	.meta,
	.ix,
	.label,
	.token,
	.facts,
	.tab,
	.pnote,
	.kept,
	.fold,
	.toast,
	.btn {
		font-family: 'IBM Plex Mono', ui-monospace, monospace;
	}
	.kicker {
		font-size: 11px;
		letter-spacing: 0.12em;
		color: var(--soft);
		margin-bottom: 4px;
	}
	h1 {
		margin: 0;
		font-size: 26px;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.1;
	}
	.dim {
		color: var(--soft);
	}
	.token {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 4px 8px;
		border: 1px solid var(--amber);
		color: var(--amber);
		font-size: 11px;
		font-weight: 500;
		letter-spacing: 0.08em;
	}
	.cells {
		display: grid;
		grid-template-columns: repeat(4, var(--s));
		gap: 1px;
	}
	.cells i {
		width: var(--s);
		height: var(--s);
		background: rgb(255 181 71 / 0.18);
	}
	.cells i.on {
		background: var(--amber);
	}
	.facts {
		display: flex;
		gap: 18px;
		margin: 12px 0 0;
		font-size: 12px;
	}
	.facts dt {
		color: var(--soft);
		font-size: 10px;
		letter-spacing: 0.12em;
	}
	.facts dd {
		margin: 2px 0 0;
		color: var(--text);
		font-weight: 500;
	}
	.label {
		margin: 16px 18px 8px;
		font-size: 11px;
		font-weight: 500;
		letter-spacing: 0.14em;
		color: var(--text);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 18px;
		border-bottom: 1px solid var(--line);
		background: rgb(11 13 16 / 0.85);
	}
	.row .ix {
		color: var(--amber);
		font-size: 12px;
		align-self: flex-start;
		padding-top: 3px;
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
	}
	.meta {
		font-size: 12px;
		color: var(--soft);
		letter-spacing: 0.02em;
	}
	.row.received .name {
		color: var(--soft);
		text-decoration: line-through;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 2px;
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		padding: 10px 12px;
		border: 1px solid transparent;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--amber);
		color: #14100a;
	}
	.btn.ghost {
		background: transparent;
		color: var(--text);
		border-color: var(--line);
	}
	.btn.claim {
		background: transparent;
		color: var(--amber);
		border-color: var(--amber);
		padding: 6px 10px;
		font-size: 12px;
	}
	.btn.wide {
		width: 100%;
	}
	.btn.tall {
		padding: 14px;
		font-size: 14px;
	}
	.thumb {
		margin-top: auto;
		padding: 12px 18px;
		background: var(--bg);
		border-top: 1px solid var(--line);
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0 18px;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0;
		border-top: 1px solid var(--line);
		border-left: 1px solid var(--line);
	}
	.cell {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 10px 10px 12px;
		min-height: 96px;
		border-right: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
		background: var(--panel);
	}
	.cell .ix {
		font-size: 10px;
		color: var(--amber);
		letter-spacing: 0.1em;
	}
	.cell.you {
		background: var(--bg);
		box-shadow: inset 0 0 0 1px var(--cyan);
	}
	.cell.you .ix {
		color: var(--cyan);
	}
	.cell.ghost {
		background: transparent;
	}
	.pname {
		font-size: 17px;
		font-weight: 600;
		margin-top: auto;
	}
	.pnote {
		font-size: 10px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--soft);
	}
	.cell.empty .pname {
		color: var(--soft);
	}
	.actionbar {
		margin-top: auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 18px;
		background: var(--bg);
		border-top: 1px solid var(--line);
	}
	.actionbar .meta {
		font-size: 11px;
	}
	.actions {
		display: flex;
		gap: 6px;
	}
	.kept {
		margin: 0;
		padding: 8px 18px;
		font-size: 10.5px;
		letter-spacing: 0.1em;
		color: var(--cyan);
		background: rgb(116 224 236 / 0.07);
		border-bottom: 1px solid var(--line);
	}
	.lock {
		font-size: 8px;
		vertical-align: 1px;
	}
	.fold {
		margin: 0;
		padding: 14px 18px;
		background: none;
		border: 0;
		border-bottom: 1px solid var(--line);
		color: var(--soft);
		font-size: 12px;
		letter-spacing: 0.12em;
		text-align: left;
		cursor: pointer;
	}
	.tabbar {
		margin-top: auto;
		display: flex;
		background: var(--bg);
		border-top: 1px solid var(--line);
		padding: 0 0 14px;
	}
	.thumb + .tabbar,
	.actionbar + .tabbar {
		margin-top: 0;
	}
	.tab {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding-top: 10px;
		font-size: 10.5px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--soft);
		border-top: 2px solid transparent;
	}
	.tab .ix {
		font-size: 13px;
		font-weight: 600;
	}
	.tab.on {
		color: var(--amber);
		border-top-color: var(--amber);
	}
	.scrim {
		position: absolute;
		inset: 0;
		background: rgb(5 6 7 / 0.72);
	}
	.sheet {
		position: absolute;
		left: 8px;
		right: 8px;
		bottom: 8px;
		background: var(--panel);
		border: 1px solid var(--line);
		padding: 14px 16px 16px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.sheet::before,
	.sheet::after {
		content: '';
		position: absolute;
		width: 14px;
		height: 14px;
		border: 2px solid var(--amber);
	}
	.sheet::before {
		top: -2px;
		left: -2px;
		border-right: 0;
		border-bottom: 0;
	}
	.sheet::after {
		top: -2px;
		right: -2px;
		border-left: 0;
		border-bottom: 0;
	}
	.sheet-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		color: var(--soft);
	}
	.sheet h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 600;
		line-height: 1.15;
	}
	.sheet .kicker {
		margin: 4px 0 0;
	}
	.sheet .facts {
		margin: 0;
		padding: 8px 0;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}
	.notes {
		margin: 0;
		font-size: 15px;
		color: var(--text);
	}
	.link {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		font: 13px 'IBM Plex Mono', monospace;
		color: var(--cyan);
		text-decoration: underline;
	}
	.toast {
		position: absolute;
		left: -1px;
		right: -1px;
		top: -60px;
		z-index: 2;
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 10px 14px;
		background: var(--text);
		color: #0b0d10;
		font-size: 12px;
		font-weight: 500;
		letter-spacing: 0.08em;
		border-left: 4px solid var(--amber);
	}
	.toast button {
		background: #0b0d10;
		color: var(--amber);
		border: 0;
		padding: 4px 10px;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
