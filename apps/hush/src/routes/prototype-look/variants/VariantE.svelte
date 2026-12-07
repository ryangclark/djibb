<script>
	// PROTOTYPE (GH #200, round 2) · E, D tuned for long lists: playful at
	// the edges (colour-block headers, person colours, the date sticker, the
	// toast), quiet in the middle (rows share one card, hairline dividers,
	// no per-row outline or shadow, tighter spacing). Bricolage Grotesque.
	// With `stamp` it's F: the Exchange's cells token as a sticker on the
	// Exchange header, Their list and the claim sheet.
	import '@fontsource-variable/bricolage-grotesque';
	import IconUsersGroup from '@tabler/icons-svelte/icons/users-group';
	import IconGiftFilled from '@tabler/icons-svelte/icons/gift-filled';
	import IconListCheck from '@tabler/icons-svelte/icons/list-check';
	import IconInbox from '@tabler/icons-svelte/icons/inbox';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconUserPlus from '@tabler/icons-svelte/icons/user-plus';
	import IconChevronLeft from '@tabler/icons-svelte/icons/chevron-left';
	import IconChevronDown from '@tabler/icons-svelte/icons/chevron-down';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconX from '@tabler/icons-svelte/icons/x';
	import IconLock from '@tabler/icons-svelte/icons/lock';
	import { exchange, bigPeople, myList, longList, sheetItem, meta } from '../fixtures.js';

	/** @type {{ solo?: boolean, stamp?: boolean }} */
	let { solo = false, stamp = false } = $props();

	let takenOpen = $state(false);

	const palette = ['#c3a6ff', '#4fd1c5', '#ffd23f', '#ff9a7a', '#9ad0ff', '#a8e6b8', '#ffb3d1'];
	const colourOf = (/** @type {number} */ i) => palette[(i - 1 + palette.length) % palette.length];
	const tabs = [
		{ label: 'Exchanges', Icon: IconUsersGroup },
		{ label: 'Giving', Icon: IconGiftFilled },
		{ label: 'My List', Icon: IconListCheck },
		{ label: 'Inbox', Icon: IconInbox }
	];
</script>

{#snippet tabbar(/** @type {string} */ current)}
	<nav class="tabbar" aria-label="Main">
		{#each tabs as { label, Icon } (label)}
			<span class={['tab', label === current && 'on']}>
				<Icon size={22} stroke={2} aria-hidden="true" />
				{label}
			</span>
		{/each}
	</nav>
{/snippet}

{#snippet token(/** @type {string} */ where)}
	<span class={['stamp', where]} aria-label="Exchange {exchange.code}">
		<span class="dots" aria-hidden="true">
			{#each exchange.cells as on, i (i)}<i class={on ? 'on' : ''}></i>{/each}
		</span>
		<span class="code">{exchange.code}</span>
	</span>
{/snippet}

{#snippet theirListScreen()}
	<section class="screen long" aria-label="Their list">
		<header class="block with-back" style="--b:#c3a6ff">
			<span class="backbtn"><IconChevronLeft size={20} stroke={2.5} aria-hidden="true" /></span>
			<div class="grow">
				<p class="over">{exchange.name}</p>
				<h1>{longList.person}’s list</h1>
			</div>
			<span class="avatar">G</span>
		</header>
		{#if stamp}{@render token('on-head')}{/if}
		<div class="scroll">
			<p class="kept"><IconLock size={15} stroke={2.25} aria-hidden="true" /> Grandma can’t see claims. Kept by hush.</p>
			<h2 class="section">Their list <span class="pill">{longList.wanted.length} left</span></h2>
			<ul class="list" aria-label="Their list">
				{#each longList.wanted as item (item.id)}
					<li class="row">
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
				Taken ({longList.taken.length})
				<IconChevronDown size={16} stroke={2.5} aria-hidden="true" />
			</button>
			{#if takenOpen}
				<ul class="list taken">
					{#each longList.taken as item (item.id)}
						<li class="row"><span class="body"><span class="name">{item.name}</span></span></li>
					{/each}
				</ul>
			{/if}
			<div class="spacer"></div>
		</div>
		{@render tabbar('Exchanges')}
	</section>
{/snippet}

{#if solo}
	<div class="ve solo">{@render theirListScreen()}</div>
{:else}
	<div class="ve">
		<p class="proto-note">
			{stamp ? 'F · E + the cells token as a sticker' : 'E · D tuned for long lists'} — Bricolage Grotesque
		</p>
		<div class="screens">
			<!-- 1. My List -->
			<section class="screen" aria-label="My List">
				<header class="block" style="--b:#ff9a7a">
					<h1>My List</h1>
					<p class="sub">{myList.length} things you’d love</p>
				</header>
				<ul class="list" aria-label="My List">
					{#each myList as item (item.id)}
						<li class={['row', item.received && 'received']}>
							<span class="body">
								<span class="name">{item.name}</span>
								<span class="meta">{#if item.received}Received · {/if}{meta(item)}</span>
							</span>
						</li>
					{/each}
				</ul>
				<div class="thumb">
					<button type="button" class="btn primary wide">
						<IconPlus size={20} stroke={2.5} aria-hidden="true" /> Add something
					</button>
				</div>
				{@render tabbar('My List')}
			</section>

			<!-- 2. Exchange, 12 people -->
			<section class="screen long" aria-label="Exchange">
				<header class="block with-back" style="--b:#4fd1c5">
					<span class="backbtn"><IconChevronLeft size={20} stroke={2.5} aria-hidden="true" /></span>
					<div class="grow">
						<h1>{exchange.name}</h1>
						<p class="sub">{exchange.mode} · You organize this</p>
					</div>
					<span class="sticker"><b>DEC</b><b class="big">24</b></span>
				</header>
				{#if stamp}{@render token('on-head')}{/if}
				<h2 class="section">People <span class="pill">{bigPeople.length}</span></h2>
				<ul class="grid">
					{#each bigPeople as p, i (p.id)}
						<li class={['person', p.you && 'you']} style="--b:{p.you ? 'transparent' : colourOf(i)}">
							<span class="initial">{p.you ? '★' : p.name.charAt(0)}</span>
							<span class="pname">{p.name}</span>
							<span class="pnote">{p.note}</span>
						</li>
					{/each}
				</ul>
				<div class="spacer"></div>
				<div class="actionbar">
					<span class="count"><b>10</b>/12 joined</span>
					<div class="actions">
						<button type="button" class="btn icon" aria-label="Add people">
							<IconUserPlus size={20} stroke={2.25} aria-hidden="true" />
						</button>
						<button type="button" class="btn primary">
							<IconGiftFilled size={18} aria-hidden="true" /> Share my list
						</button>
					</div>
				</div>
				{@render tabbar('Exchanges')}
			</section>

			<!-- 3. Their list, 20 items -->
			{@render theirListScreen()}

			<!-- 4. Sheet + toast -->
			<section class="screen" aria-label="Item sheet">
				<header class="block with-back" style="--b:#c3a6ff">
					<span class="backbtn"><IconChevronLeft size={20} stroke={2.5} aria-hidden="true" /></span>
					<div class="grow"><h1>{longList.person}’s list</h1></div>
				</header>
				<ul class="list">
					{#each longList.wanted.slice(0, 6) as item (item.id)}
						<li class="row"><span class="body"><span class="name">{item.name}</span></span></li>
					{/each}
				</ul>
				<div class="scrim"></div>
				<div class="sheet" role="dialog" aria-label={sheetItem.name}>
					<div class="toast" role="status">
						<span><b>Claimed!</b> It’s a secret.</span>
						<button type="button">Undo</button>
					</div>
					<div class="card">
						{#if stamp}{@render token('on-sheet')}{/if}
						<div class="sheet-head">
							<h2>{sheetItem.name}</h2>
							<span class="x"><IconX size={18} stroke={2.5} aria-hidden="true" /></span>
						</div>
						<div class="chips">
							<span class="chip" style="--b:#ffd23f">{sheetItem.price}</span>
							<span class="chip" style="--b:#4fd1c5">Just one</span>
						</div>
						<p class="notes">{sheetItem.notes}</p>
						<span class="link"><IconExternalLink size={18} stroke={2.25} aria-hidden="true" /> {sheetItem.link}</span>
						<button type="button" class="btn primary wide tall">Claim it</button>
					</div>
				</div>
			</section>
		</div>
	</div>
{/if}

<style>
	.ve {
		--ink: #1a1423;
		--soft: #574f66; /* 7.9:1 on white, 7.3:1 on cream */
		--hair: #efe5d3;
		--cream: #fff6e5;
		--sun: #ffd23f;
		background: #ffe9c2;
		color: var(--ink);
		font-family: 'Bricolage Grotesque Variable', system-ui, sans-serif;
		font-size: 16px;
		line-height: 1.3;
		padding: 8px 0 24px;
	}
	.ve.solo {
		padding: 0;
	}
	.proto-note {
		font: 12px ui-monospace, monospace;
		color: #3d3226;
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
		background: var(--cream);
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
			border-radius: 32px;
			border: 3px solid var(--ink);
		}
	}
	.spacer {
		flex: 1;
		min-height: 16px;
	}
	/* Edges: loud. */
	.block {
		background: var(--b);
		margin: 12px 12px 0;
		padding: 20px 18px 18px;
		border: 2.5px solid var(--ink);
		border-radius: 26px;
		box-shadow: 4px 4px 0 var(--ink);
		flex: none;
	}
	.block.with-back {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 14px 12px;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.backbtn {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		flex: none;
		border-radius: 999px;
		background: #fff;
		border: 2px solid var(--ink);
	}
	h1 {
		margin: 0;
		font-size: 28px;
		font-weight: 800;
		line-height: 1;
		letter-spacing: -0.02em;
		font-stretch: 85%;
	}
	.block.with-back h1 {
		font-size: 22px;
	}
	.sub,
	.over {
		margin: 6px 0 0;
		font-size: 14px;
		font-weight: 600;
	}
	.over {
		margin: 0 0 3px;
		font-size: 13px;
	}
	.sticker {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 60px;
		height: 60px;
		border-radius: 999px;
		background: var(--sun);
		border: 2.5px solid var(--ink);
		transform: rotate(8deg);
		font-size: 12px;
		line-height: 1;
	}
	.sticker .big {
		font-size: 23px;
		font-weight: 800;
	}
	.avatar {
		flex: none;
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 15px;
		background: #fff;
		border: 2.5px solid var(--ink);
		font-size: 22px;
		font-weight: 800;
		transform: rotate(-6deg);
	}
	/* The cells token as a sticker (F). */
	.stamp {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 5px 12px 5px 6px;
		background: var(--sun);
		border: 2px solid var(--ink);
		border-radius: 12px;
		box-shadow: 2px 2px 0 var(--ink);
		position: relative;
		z-index: 1;
	}
	.stamp.on-head {
		margin: -14px 0 0 28px;
		transform: rotate(-3deg);
	}
	.stamp.on-sheet {
		margin: -34px 0 0 -4px;
		transform: rotate(-4deg);
	}
	.dots {
		display: grid;
		grid-template-columns: repeat(4, 5px);
		gap: 1.5px;
		padding: 3px;
		background: #fff;
		border-radius: 6px;
		border: 1.5px solid var(--ink);
	}
	.dots i {
		width: 5px;
		height: 5px;
		border-radius: 1.5px;
		background: #eee6d6;
	}
	.dots i.on {
		background: var(--ink);
	}
	.code {
		font-size: 13px;
		font-weight: 800;
		letter-spacing: 0.04em;
		font-variant-numeric: tabular-nums;
	}
	/* Middle: quiet. */
	.kept {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 14px 16px 0;
		font-size: 13.5px;
		font-weight: 600;
		color: var(--soft);
	}
	.section {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 16px 16px 8px;
		font-size: 17px;
		font-weight: 800;
	}
	.pill {
		padding: 1px 9px;
		border-radius: 999px;
		background: var(--ink);
		color: var(--sun);
		font-size: 12.5px;
		font-weight: 700;
	}
	.list {
		list-style: none;
		margin: 14px 12px 0;
		padding: 2px 0;
		background: #fff;
		border: 1.5px solid #e3d6bf;
		border-radius: 20px;
	}
	.section + .list {
		margin-top: 0;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 9px 12px 9px 16px;
	}
	.row + .row {
		border-top: 1px solid var(--hair);
	}
	.body {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name {
		font-size: 16px;
		font-weight: 600;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.meta {
		font-size: 13.5px;
		font-weight: 500;
		color: var(--soft);
	}
	.row.received .name,
	.taken .name {
		color: var(--soft);
		text-decoration: line-through;
	}
	.claim {
		flex: none;
		padding: 5px 13px;
		border-radius: 999px;
		/* Outline only: sixteen yellow pills in a column shout. */
		border: 1.5px solid var(--ink);
		background: #fff;
		color: var(--ink);
		font: inherit;
		font-size: 14px;
		font-weight: 800;
		cursor: pointer;
	}
	.fold {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin: 12px 16px 0;
		padding: 5px 12px;
		background: transparent;
		border: 2px dashed var(--ink);
		border-radius: 999px;
		font: inherit;
		font-size: 14px;
		font-weight: 700;
		color: var(--ink);
		cursor: pointer;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 999px;
		font: inherit;
		font-size: 16px;
		font-weight: 800;
		padding: 11px 18px;
		border: 2.5px solid var(--ink);
		background: #fff;
		color: var(--ink);
		box-shadow: 3px 3px 0 var(--ink);
		cursor: pointer;
	}
	.btn.primary {
		background: var(--ink);
		color: var(--sun);
	}
	.btn.icon {
		padding: 10px;
		background: var(--sun);
	}
	.btn.wide {
		width: 100%;
	}
	.btn.tall {
		padding: 15px;
		font-size: 18px;
	}
	.thumb {
		margin-top: auto;
		padding: 12px 14px 10px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0 12px;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}
	.person {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1px;
		padding: 10px 4px 9px;
		text-align: center;
		background: var(--b);
		border: 2px solid var(--ink);
		border-radius: 20px;
		box-shadow: 2px 2px 0 var(--ink);
		min-width: 0;
	}
	.person.you {
		box-shadow: none;
		border-style: dashed;
	}
	.initial {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border-radius: 999px;
		background: #fff;
		border: 2px solid var(--ink);
		font-size: 17px;
		font-weight: 800;
		margin-bottom: 3px;
	}
	.pname {
		max-width: 100%;
		font-size: 15px;
		font-weight: 800;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pnote {
		font-size: 11.5px;
		font-weight: 600;
	}
	.actionbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 14px 10px;
	}
	.count {
		font-size: 15px;
		font-weight: 600;
	}
	.count b {
		font-size: 22px;
		font-weight: 800;
	}
	.actions {
		display: flex;
		gap: 10px;
	}
	.tabbar {
		flex: none;
		margin: 0 12px 14px;
		display: flex;
		padding: 6px;
		background: var(--ink);
		border-radius: 999px;
	}
	.thumb + .tabbar {
		margin-top: 0;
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
		padding: 6px 0;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 700;
		color: #ece6f7;
	}
	.tab.on {
		background: var(--sun);
		color: var(--ink);
	}
	.scrim {
		position: absolute;
		inset: 0;
		background: rgb(26 20 35 / 0.45);
	}
	.sheet {
		position: absolute;
		left: 10px;
		right: 10px;
		bottom: 10px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.card {
		background: #fff;
		border: 2.5px solid var(--ink);
		border-radius: 30px;
		box-shadow: 5px 5px 0 var(--ink);
		padding: 20px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.sheet-head {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}
	.sheet h2 {
		margin: 0;
		font-size: 24px;
		font-weight: 800;
		line-height: 1.05;
	}
	.x {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		flex: none;
		border-radius: 999px;
		border: 2px solid var(--ink);
	}
	.chips {
		display: flex;
		gap: 8px;
	}
	.chip {
		padding: 4px 12px;
		border-radius: 999px;
		background: var(--b);
		border: 2px solid var(--ink);
		font-weight: 800;
		font-size: 15px;
	}
	.notes {
		margin: 0;
		font-size: 16px;
		font-weight: 500;
	}
	.link {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		font-weight: 700;
		text-decoration: underline;
		text-decoration-thickness: 2px;
		text-underline-offset: 3px;
	}
	.toast {
		align-self: center;
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 8px 8px 8px 18px;
		background: var(--sun);
		border: 2.5px solid var(--ink);
		border-radius: 999px;
		box-shadow: 3px 3px 0 var(--ink);
		font-size: 15px;
		transform: rotate(-1.5deg);
	}
	.toast button {
		background: var(--ink);
		color: var(--sun);
		border: 0;
		border-radius: 999px;
		padding: 6px 14px;
		font: inherit;
		font-weight: 800;
		cursor: pointer;
	}
</style>
