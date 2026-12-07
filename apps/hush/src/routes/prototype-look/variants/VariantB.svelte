<script>
	// PROTOTYPE (GH #200) · B, Paper & ribbon: warm stationery. Fraunces
	// (OFL) for names and headings, system sans for the small print; cards
	// are gift tags, a ribbon runs down the header, a wax-seal "kept by hush".
	import '@fontsource-variable/fraunces';
	import IconUsersGroup from '@tabler/icons-svelte/icons/users-group';
	import IconGift from '@tabler/icons-svelte/icons/gift';
	import IconListCheck from '@tabler/icons-svelte/icons/list-check';
	import IconInbox from '@tabler/icons-svelte/icons/inbox';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconUserPlus from '@tabler/icons-svelte/icons/user-plus';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconX from '@tabler/icons-svelte/icons/x';
	import { exchange, people, myList, theirList, sheetItem, meta } from '../fixtures.js';

	let takenOpen = $state(false);

	const tabs = [
		{ label: 'Exchanges', Icon: IconUsersGroup },
		{ label: 'Giving', Icon: IconGift },
		{ label: 'My List', Icon: IconListCheck },
		{ label: 'Inbox', Icon: IconInbox }
	];
</script>

{#snippet tabbar(/** @type {string} */ current)}
	<nav class="tabbar" aria-label="Main">
		{#each tabs as { label, Icon } (label)}
			<span class={['tab', label === current && 'on']}>
				<Icon size={22} stroke={1.75} aria-hidden="true" />
				{label}
			</span>
		{/each}
	</nav>
{/snippet}

{#snippet seal()}
	<span class="seal" aria-hidden="true">h</span>
{/snippet}

<div class="vb">
	<p class="proto-note">B · Paper &amp; ribbon — Fraunces + system sans, gift tags</p>
	<div class="screens">
		<!-- 1. My List -->
		<section class="screen" aria-label="My List">
			<header class="head">
				<div class="ribbon" aria-hidden="true"></div>
				<h1>My List</h1>
				<p class="sub">Your wishlist, all year round</p>
			</header>
			<ul class="rows">
				{#each myList as item, i (item.id)}
					<li class="row">
						<span class="num">{i + 1}.</span>
						<span class="body">
							<span class={['name', item.received && 'received']}>{item.name}</span>
							<span class="meta">{#if item.received}Received · {/if}{meta(item)}</span>
						</span>
					</li>
				{/each}
			</ul>
			<div class="thumb">
				<button type="button" class="btn primary wide">
					<IconPlus size={18} stroke={2} aria-hidden="true" /> Add to my list
				</button>
			</div>
			{@render tabbar('My List')}
		</section>

		<!-- 2. Exchange -->
		<section class="screen" aria-label="Exchange">
			<header class="head with-back">
				<div class="ribbon" aria-hidden="true"></div>
				<IconChevronLeft size={22} stroke={1.75} aria-hidden="true" class="back" />
				<div>
					<h1>{exchange.name}</h1>
					<p class="sub">
						<span class="date">{exchange.date}</span> · {exchange.mode} · You organize this
					</p>
				</div>
			</header>
			<h2 class="label">People</h2>
			<ul class="grid">
				{#each people as p (p.id)}
					<li class={['tag', p.you && 'you']}>
						<span class="hole" aria-hidden="true"></span>
						<span class="to">{p.you ? 'from' : 'to'}</span>
						<span class="pname">{p.name}</span>
						<span class="pnote">{p.note}</span>
					</li>
				{/each}
			</ul>
			<div class="actionbar">
				<span class="meta">4 of 5 joined</span>
				<div class="actions">
					<button type="button" class="btn ghost icon" aria-label="Add people">
						<IconUserPlus size={18} stroke={1.75} aria-hidden="true" />
					</button>
					<button type="button" class="btn primary">
						<IconGift size={18} stroke={1.75} aria-hidden="true" /> Share my list
					</button>
				</div>
			</div>
			{@render tabbar('Exchanges')}
		</section>

		<!-- 3. Their list -->
		<section class="screen" aria-label="Their list">
			<header class="head with-back">
				<div class="ribbon" aria-hidden="true"></div>
				<IconChevronLeft size={22} stroke={1.75} aria-hidden="true" class="back" />
				<div>
					<h1>For {theirList.person}</h1>
					<p class="sub">{exchange.name} · {exchange.shortDate}</p>
				</div>
			</header>
			<p class="kept">{@render seal()} <span>What’s claimed stays between the givers. <i>Kept by hush.</i></span></p>
			<h2 class="label">Their list ({theirList.wanted.length + theirList.taken.length})</h2>
			<ul class="rows cards">
				{#each theirList.wanted as item (item.id)}
					<li class="card">
						<span class="body">
							<span class="name">{item.name}</span>
							<span class="meta">{meta(item, 'as many as they like')}</span>
						</span>
						<button type="button" class="btn small">Claim</button>
					</li>
				{/each}
			</ul>
			<button
				type="button"
				class="fold"
				aria-expanded={takenOpen}
				onclick={() => (takenOpen = !takenOpen)}
			>
				<span>Taken ({theirList.taken.length})</span>
				<IconChevronDown size={18} stroke={1.75} aria-hidden="true" />
			</button>
			{#if takenOpen}
				<ul class="rows">
					{#each theirList.taken as item (item.id)}
						<li class="row"><span class="name received">{item.name}</span></li>
					{/each}
				</ul>
			{/if}
			{@render tabbar('Exchanges')}
		</section>

		<!-- 4. Sheet + toast -->
		<section class="screen" aria-label="Item sheet">
			<header class="head with-back">
				<div class="ribbon" aria-hidden="true"></div>
				<IconChevronLeft size={22} stroke={1.75} aria-hidden="true" class="back" />
				<div>
					<h1>For {theirList.person}</h1>
					<p class="sub">{exchange.name}</p>
				</div>
			</header>
			<ul class="rows cards">
				{#each theirList.wanted.slice(0, 3) as item (item.id)}
					<li class="card"><span class="name">{item.name}</span></li>
				{/each}
			</ul>
			<div class="scrim"></div>
			<div class="sheet" role="dialog" aria-label={sheetItem.name}>
				<div class="toast" role="status">
					<span>Claimed. Grandma won’t see.</span>
					<button type="button">Undo</button>
				</div>
				<div class="paper">
					<div class="sheet-head">
						<h2>{sheetItem.name}</h2>
						<IconX size={20} stroke={1.75} aria-hidden="true" />
					</div>
					<p class="price">{sheetItem.price} <span class="meta">· just one</span></p>
					<p class="notes">“{sheetItem.notes}”</p>
					<span class="link"><IconExternalLink size={16} stroke={1.75} aria-hidden="true" /> {sheetItem.link}</span>
					<button type="button" class="btn primary wide tall">Claim</button>
					<p class="fine">{@render seal()} Kept by hush</p>
				</div>
			</div>
		</section>
	</div>
</div>

<style>
	.vb {
		--ink: #2b211c;
		--soft: #6b5a4e; /* 5.6:1 on cream */
		--line: #e3d5c0;
		--cream: #f6efe3;
		--card: #fffbf4;
		--berry: #9b2335; /* 7.4:1 on card */
		--berry-dark: #7d1a29;
		--pine: #2d5a47; /* 7.6:1 on card */
		--kraft: #c9a97c;
		background: #e8dfd0;
		color: var(--ink);
		font-family: -apple-system, system-ui, 'Segoe UI', Roboto, sans-serif;
		font-size: 16px;
		line-height: 1.4;
		padding: 8px 0 24px;
	}
	.proto-note {
		font: 12px ui-monospace, monospace;
		color: #4d3f35;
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
		background: var(--cream);
		display: flex;
		flex-direction: column;
	}
	@media (min-width: 840px) {
		.screen {
			border-radius: 18px;
		}
	}
	.head {
		position: relative;
		padding: 26px 20px 18px 36px;
		background: var(--card);
		border-bottom: 1px solid var(--line);
	}
	.head.with-back {
		display: flex;
		gap: 4px;
		padding-left: 26px;
	}
	.ribbon {
		position: absolute;
		left: 12px;
		top: 0;
		bottom: -14px;
		width: 8px;
		background: var(--berry);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% calc(100% - 6px), 0 100%);
	}
	.head :global(.back) {
		color: var(--soft);
		margin-top: 4px;
		flex: none;
	}
	h1,
	h2,
	.name,
	.pname,
	.price {
		font-family: 'Fraunces Variable', Georgia, serif;
		font-optical-sizing: auto;
	}
	h1 {
		margin: 0;
		font-size: 26px;
		font-weight: 600;
		line-height: 1.15;
		font-variation-settings: 'SOFT' 100;
	}
	.sub {
		margin: 4px 0 0;
		font-size: 14px;
		color: var(--soft);
	}
	.date {
		color: var(--berry);
		font-weight: 600;
	}
	.label {
		margin: 20px 20px 8px;
		font-size: 17px;
		font-weight: 500;
		font-style: italic;
		color: var(--soft);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 8px 20px 0;
	}
	.row {
		display: flex;
		gap: 10px;
		padding: 12px 0;
		border-bottom: 1px dashed var(--line);
	}
	.num {
		font-family: 'Fraunces Variable', Georgia, serif;
		color: var(--berry);
		font-weight: 600;
		width: 18px;
		flex: none;
		padding-top: 1px;
	}
	.body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name {
		font-size: 17px;
		font-weight: 450;
	}
	.received {
		color: var(--soft);
		text-decoration: line-through;
		text-decoration-color: var(--berry);
	}
	.meta {
		font-size: 14px;
		color: var(--soft);
	}
	.cards {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.card {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 14px 14px 14px 16px;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 6px;
		box-shadow: 0 1px 0 var(--line), 0 2px 0 #ecdfcb;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 10px;
		font: inherit;
		font-size: 15px;
		font-weight: 600;
		padding: 11px 16px;
		border: 0;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--berry);
		color: #fffbf4;
		box-shadow: inset 0 0 0 2px var(--berry), inset 0 0 0 3px rgb(255 251 244 / 0.35);
	}
	.btn.ghost {
		background: var(--card);
		color: var(--berry);
		border: 1.5px dashed var(--berry);
	}
	.btn.icon {
		padding: 10px;
	}
	.btn.small {
		background: transparent;
		color: var(--pine);
		border: 1.5px solid var(--pine);
		padding: 6px 12px;
		font-size: 14px;
		flex: none;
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
		padding: 12px 20px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0 20px;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 14px 10px;
	}
	.tag {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		padding: 26px 6px 14px;
		background: var(--card);
		border: 1px solid var(--kraft);
		border-radius: 4px 4px 10px 10px;
		clip-path: polygon(18px 0, calc(100% - 18px) 0, 100% 18px, 100% 100%, 0 100%, 0 18px);
	}
	.tag:nth-child(3n + 2) {
		transform: rotate(1.2deg);
	}
	.tag:nth-child(3n) {
		transform: rotate(-1deg);
	}
	.tag.you {
		background: #efe5d4;
	}
	.hole {
		position: absolute;
		top: 8px;
		width: 10px;
		height: 10px;
		border-radius: 999px;
		background: var(--cream);
		border: 1.5px solid var(--kraft);
	}
	.to {
		font-size: 12px;
		font-style: italic;
		font-family: 'Fraunces Variable', Georgia, serif;
		color: var(--soft);
	}
	.pname {
		font-size: 18px;
		font-weight: 600;
		line-height: 1.2;
	}
	.pnote {
		font-size: 12px;
		color: var(--pine);
		margin-top: 2px;
	}
	.tag.you .pnote {
		color: var(--soft);
	}
	.actionbar {
		margin-top: auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 20px;
		background: var(--card);
		border-top: 1px solid var(--line);
	}
	.actions {
		display: flex;
		gap: 8px;
	}
	.kept {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 18px 20px 0;
		font-size: 13px;
		color: var(--soft);
	}
	.kept i {
		font-family: 'Fraunces Variable', Georgia, serif;
		color: var(--berry);
	}
	.seal {
		flex: none;
		display: inline-grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 999px;
		background: var(--berry);
		color: #fffbf4;
		font: italic 600 15px 'Fraunces Variable', Georgia, serif;
		box-shadow: 0 0 0 3px rgb(155 35 53 / 0.18);
	}
	.fold {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin: 18px 20px 0;
		padding: 10px 14px;
		background: transparent;
		border: 1px dashed var(--kraft);
		border-radius: 6px;
		font: inherit;
		font-size: 15px;
		color: var(--soft);
		cursor: pointer;
	}
	.tabbar {
		margin-top: auto;
		display: flex;
		background: var(--card);
		border-top: 2px dashed var(--line);
		padding: 8px 0 16px;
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
		font-size: 11px;
		color: var(--soft);
	}
	.tab.on {
		color: var(--berry);
		font-weight: 700;
	}
	.scrim {
		position: absolute;
		inset: 0;
		background: rgb(43 33 28 / 0.4);
	}
	.sheet {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.paper {
		background: var(--card);
		border-radius: 14px 14px 0 0;
		border-top: 6px solid var(--berry);
		padding: 18px 22px 22px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.sheet-head {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		color: var(--soft);
	}
	.sheet h2 {
		margin: 0;
		font-size: 22px;
		font-weight: 600;
		color: var(--ink);
		line-height: 1.2;
	}
	.price {
		margin: 0;
		font-size: 20px;
		font-weight: 600;
		color: var(--pine);
	}
	.notes {
		margin: 0;
		font-size: 15px;
		font-style: italic;
	}
	.link {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		color: var(--pine);
		text-decoration: underline;
		font-size: 15px;
	}
	.fine {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		margin: 2px 0 0;
		font: italic 14px 'Fraunces Variable', Georgia, serif;
		color: var(--berry);
	}
	.fine .seal {
		width: 20px;
		height: 20px;
		font-size: 12px;
	}
	.toast {
		align-self: center;
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 10px 16px 10px 28px;
		background: var(--pine);
		color: #fffbf4;
		font-size: 14px;
		clip-path: polygon(14px 0, 100% 0, 100% 100%, 14px 100%, 0 50%);
		border-radius: 0 8px 8px 0;
	}
	.toast button {
		background: #fffbf4;
		color: var(--pine);
		border: 0;
		border-radius: 6px;
		padding: 4px 10px;
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}
</style>
