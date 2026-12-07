<script>
	// PROTOTYPE (GH #200) · D, Playful: bold colour blocks, chunky outlines,
	// friendly heavy type. Bricolage Grotesque (OFL) throughout. Each person
	// gets their own colour, carried onto their list. Works for a birthday as
	// much as Christmas.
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
	import { exchange, people, myList, theirList, sheetItem, meta } from '../fixtures.js';

	let takenOpen = $state(false);

	const colours = ['#ffffff', '#c3a6ff', '#4fd1c5', '#ffd23f', '#ff9a7a'];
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

<div class="vd">
	<p class="proto-note">D · Playful — Bricolage Grotesque, colour blocks, chunky outlines</p>
	<div class="screens">
		<!-- 1. My List -->
		<section class="screen" aria-label="My List">
			<header class="block" style="--b:#ff9a7a">
				<h1>My List</h1>
				<p class="sub">{myList.length} things you’d love</p>
			</header>
			<ul class="rows">
				{#each myList as item (item.id)}
					<li class={['item', item.received && 'received']}>
						<span class="name">{item.name}</span>
						<span class="meta">{#if item.received}Received! · {/if}{meta(item)}</span>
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

		<!-- 2. Exchange -->
		<section class="screen" aria-label="Exchange">
			<header class="block with-back" style="--b:#4fd1c5">
				<span class="backbtn"><IconChevronLeft size={22} stroke={2.5} aria-hidden="true" /></span>
				<div class="grow">
					<h1>{exchange.name}</h1>
					<p class="sub">{exchange.mode} · You organize this</p>
				</div>
				<span class="sticker"><b>DEC</b><b class="big">24</b></span>
			</header>
			<ul class="grid">
				{#each people as p, i (p.id)}
					<li class={['person', p.you && 'you']} style="--b:{colours[i]}">
						<span class="initial">{p.you ? '★' : p.name.charAt(0)}</span>
						<span class="pname">{p.name}</span>
						<span class="pnote">{p.note}</span>
					</li>
				{/each}
			</ul>
			<div class="actionbar">
				<span class="count"><b>4</b>/5 joined</span>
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

		<!-- 3. Their list -->
		<section class="screen" aria-label="Their list">
			<header class="block with-back" style="--b:#c3a6ff">
				<span class="backbtn"><IconChevronLeft size={22} stroke={2.5} aria-hidden="true" /></span>
				<div class="grow">
					<p class="over">{exchange.name}</p>
					<h1>{theirList.person}’s list</h1>
				</div>
				<span class="avatar">G</span>
			</header>
			<p class="kept"><IconLock size={16} stroke={2.25} aria-hidden="true" /> Grandma can’t see claims. Kept by hush.</p>
			<ul class="rows">
				{#each theirList.wanted as item (item.id)}
					<li class="item split">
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
				Taken ({theirList.taken.length})
				<IconChevronDown size={18} stroke={2.5} aria-hidden="true" />
			</button>
			{#if takenOpen}
				<ul class="rows">
					{#each theirList.taken as item (item.id)}
						<li class="item received"><span class="name">{item.name}</span></li>
					{/each}
				</ul>
			{/if}
			{@render tabbar('Exchanges')}
		</section>

		<!-- 4. Sheet + toast -->
		<section class="screen" aria-label="Item sheet">
			<header class="block with-back" style="--b:#c3a6ff">
				<span class="backbtn"><IconChevronLeft size={22} stroke={2.5} aria-hidden="true" /></span>
				<div class="grow">
					<h1>{theirList.person}’s list</h1>
				</div>
			</header>
			<ul class="rows">
				{#each theirList.wanted.slice(0, 3) as item (item.id)}
					<li class="item"><span class="name">{item.name}</span></li>
				{/each}
			</ul>
			<div class="scrim"></div>
			<div class="sheet" role="dialog" aria-label={sheetItem.name}>
				<div class="toast" role="status">
					<span><b>Claimed!</b> It’s a secret.</span>
					<button type="button">Undo</button>
				</div>
				<div class="card">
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

<style>
	.vd {
		--ink: #1a1423;
		--soft: #4f4760; /* 8.6:1 on white, 7.9:1 on cream */
		--cream: #fff6e5;
		--sun: #ffd23f;
		background: #ffe9c2;
		color: var(--ink);
		font-family: 'Bricolage Grotesque Variable', system-ui, sans-serif;
		font-size: 16px;
		line-height: 1.3;
		padding: 8px 0 24px;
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
			border-radius: 32px;
			border: 3px solid var(--ink);
		}
	}
	.block {
		background: var(--b);
		margin: 12px 12px 0;
		padding: 22px 20px 20px;
		border: 2.5px solid var(--ink);
		border-radius: 28px;
		box-shadow: 4px 4px 0 var(--ink);
	}
	.block.with-back {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 16px 14px 16px 12px;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.backbtn {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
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
		margin: 0 0 4px;
		font-size: 13px;
	}
	.sticker {
		flex: none;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 62px;
		height: 62px;
		border-radius: 999px;
		background: var(--sun);
		border: 2.5px solid var(--ink);
		transform: rotate(8deg);
		font-size: 12px;
		line-height: 1;
	}
	.sticker .big {
		font-size: 24px;
		font-weight: 800;
	}
	.avatar {
		flex: none;
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border-radius: 16px;
		background: #fff;
		border: 2.5px solid var(--ink);
		font-size: 24px;
		font-weight: 800;
		transform: rotate(-6deg);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 14px 12px 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.item {
		display: flex;
		flex-direction: column;
		padding: 12px 16px;
		background: #fff;
		border: 2px solid var(--ink);
		border-radius: 18px;
	}
	.item.split {
		flex-direction: row;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name {
		font-size: 17px;
		font-weight: 700;
	}
	.meta {
		font-size: 14px;
		font-weight: 500;
		color: var(--soft);
	}
	.item.received {
		background: transparent;
		border-style: dashed;
	}
	.item.received .name {
		color: var(--soft);
		text-decoration: line-through;
		text-decoration-thickness: 2px;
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
		color: var(--sun); /* 12.9:1 */
	}
	.btn.icon {
		padding: 10px;
		background: var(--sun);
	}
	.btn.claim {
		background: var(--sun);
		padding: 7px 16px;
		font-size: 15px;
		flex: none;
		box-shadow: 2px 2px 0 var(--ink);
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
		padding: 18px 12px 0;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 10px;
	}
	.person {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: 14px 6px 12px;
		text-align: center;
		background: var(--b);
		border: 2.5px solid var(--ink);
		border-radius: 24px;
		box-shadow: 3px 3px 0 var(--ink);
	}
	.person.you {
		box-shadow: none;
		border-style: dashed;
		background: transparent;
	}
	.initial {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 999px;
		background: #fff;
		border: 2px solid var(--ink);
		font-size: 20px;
		font-weight: 800;
		margin-bottom: 4px;
	}
	.pname {
		font-size: 16px;
		font-weight: 800;
	}
	.pnote {
		font-size: 12px;
		font-weight: 600;
	}
	.actionbar {
		margin-top: auto;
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
	.kept {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 14px 14px 0;
		font-size: 14px;
		font-weight: 600;
		color: var(--soft);
	}
	.fold {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin: 16px 14px 0;
		padding: 6px 14px;
		background: transparent;
		border: 2px dashed var(--ink);
		border-radius: 999px;
		font: inherit;
		font-size: 15px;
		font-weight: 700;
		color: var(--ink);
		cursor: pointer;
	}
	.tabbar {
		margin: auto 12px 14px;
		display: flex;
		padding: 6px;
		background: var(--ink);
		border-radius: 999px;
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
		gap: 1px;
		padding: 6px 0;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 700;
		color: #ece6f7; /* 14:1 on ink */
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
		gap: 12px;
	}
	.card {
		background: #fff;
		border: 2.5px solid var(--ink);
		border-radius: 30px;
		box-shadow: 5px 5px 0 var(--ink);
		padding: 20px 20px 20px;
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
		letter-spacing: -0.01em;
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
