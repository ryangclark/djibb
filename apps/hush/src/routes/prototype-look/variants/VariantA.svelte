<script>
	// PROTOTYPE (GH #200) · A, Quiet: whispery, airy, ink on paper. The
	// current palette evolved; system type only; thin icons; hairlines, no
	// shadows except the sheet.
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
				<Icon size={22} stroke={label === current ? 1.75 : 1.25} aria-hidden="true" />
				{label}
			</span>
		{/each}
	</nav>
{/snippet}

<div class="va">
	<p class="proto-note">A · Quiet — system type, ink &amp; paper, lots of air</p>
	<div class="screens">
		<!-- 1. My List -->
		<section class="screen" aria-label="My List">
			<header class="head">
				<h1>My List</h1>
				<p class="sub">Kept all year. Shared only where you say.</p>
			</header>
			<ul class="rows">
				{#each myList as item (item.id)}
					<li class="row">
						<span class={['name', item.received && 'received']}>{item.name}</span>
						<span class="meta">
							{#if item.received}Received · {/if}{meta(item)}
						</span>
					</li>
				{/each}
			</ul>
			<div class="thumb">
				<button type="button" class="btn primary wide">
					<IconPlus size={18} stroke={1.5} aria-hidden="true" /> Add something
				</button>
			</div>
			{@render tabbar('My List')}
		</section>

		<!-- 2. Exchange people grid -->
		<section class="screen" aria-label="Exchange">
			<header class="head with-back">
				<IconChevronLeft size={22} stroke={1.25} aria-hidden="true" class="back" />
				<div>
					<h1>{exchange.name}</h1>
					<p class="sub">{exchange.date} · {exchange.mode} · You organize this</p>
				</div>
			</header>
			<h2 class="label">People</h2>
			<ul class="grid">
				{#each people as p (p.id)}
					<li class={['person', p.you && 'you']}>
						<span class="avatar">{p.you ? '·' : p.name.charAt(0)}</span>
						<span class="pname">{p.name}</span>
						<span class="pnote">{p.note}</span>
					</li>
				{/each}
			</ul>
			<div class="actionbar">
				<span class="meta">4 of 5 joined</span>
				<div class="actions">
					<button type="button" class="btn ghost icon" aria-label="Add people">
						<IconUserPlus size={18} stroke={1.5} aria-hidden="true" />
					</button>
					<button type="button" class="btn primary">
						<IconGift size={18} stroke={1.5} aria-hidden="true" /> Share my list
					</button>
				</div>
			</div>
			{@render tabbar('Exchanges')}
		</section>

		<!-- 3. Their list -->
		<section class="screen" aria-label="Their list">
			<header class="head with-back">
				<IconChevronLeft size={22} stroke={1.25} aria-hidden="true" class="back" />
				<div>
					<h1>{theirList.person}</h1>
					<p class="sub">{exchange.name} · {exchange.shortDate}</p>
				</div>
			</header>
			<p class="kept">Grandma never sees what’s claimed. <em>Kept by hush.</em></p>
			<h2 class="label">Their list ({theirList.wanted.length + theirList.taken.length})</h2>
			<ul class="rows">
				{#each theirList.wanted as item (item.id)}
					<li class="row split">
						<span>
							<span class="name">{item.name}</span>
							<span class="meta">{meta(item, 'as many as they like')}</span>
						</span>
						<button type="button" class="btn quiet">Claim</button>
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
				<IconChevronDown size={16} stroke={1.25} aria-hidden="true" />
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
			<header class="head with-back dim">
				<IconChevronLeft size={22} stroke={1.25} aria-hidden="true" class="back" />
				<div>
					<h1>{theirList.person}</h1>
					<p class="sub">{exchange.name}</p>
				</div>
			</header>
			<ul class="rows dim">
				{#each theirList.wanted as item (item.id)}
					<li class="row"><span class="name">{item.name}</span></li>
				{/each}
			</ul>
			<div class="scrim"></div>
			<div class="sheet" role="dialog" aria-label={sheetItem.name}>
				<div class="toast" role="status">
					<span>Claimed. Only you can see that.</span>
					<button type="button">Undo</button>
				</div>
				<div class="grab"></div>
				<div class="sheet-head">
					<h2>{sheetItem.name}</h2>
					<IconX size={20} stroke={1.25} aria-hidden="true" />
				</div>
				<p class="meta big">{sheetItem.price} · just one</p>
				<p class="notes">{sheetItem.notes}</p>
				<span class="link"><IconExternalLink size={16} stroke={1.25} aria-hidden="true" /> {sheetItem.link}</span>
				<button type="button" class="btn primary wide tall">Claim</button>
				<p class="fine">Grandma won’t know. Kept by hush.</p>
			</div>
		</section>
	</div>
</div>

<style>
	.va {
		--ink: #1d1b26;
		--soft: #5f5c6c; /* 6.1:1 on paper */
		--faint: #e9e6ef;
		--paper: #f8f7fa;
		--white: #ffffff;
		--accent: #4b37b5; /* 8.3:1 on white */
		--wash: #f0edfa;
		background: #ecebf0;
		color: var(--ink);
		font-family: -apple-system, system-ui, 'Segoe UI', Roboto, sans-serif;
		font-size: 16px;
		line-height: 1.45;
		padding: 8px 0 24px;
	}
	.proto-note {
		font: 12px ui-monospace, monospace;
		color: #4a4856;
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
		background: var(--paper);
		display: flex;
		flex-direction: column;
	}
	@media (min-width: 840px) {
		.screen {
			border-radius: 28px;
		}
	}
	.head {
		padding: 36px 28px 20px;
	}
	.head.with-back {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		padding: 28px 24px 16px 16px;
	}
	.head :global(.back) {
		color: var(--soft);
		margin-top: 4px;
		flex: none;
	}
	h1 {
		margin: 0;
		font-size: 22px;
		font-weight: 500;
		letter-spacing: -0.01em;
	}
	.sub {
		margin: 4px 0 0;
		color: var(--soft);
		font-size: 14px;
	}
	.label {
		margin: 16px 28px 6px;
		font-size: 12px;
		font-weight: 500;
		color: var(--soft);
		letter-spacing: 0.08em;
		text-transform: lowercase;
		font-variant: small-caps;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0 28px;
	}
	.row {
		display: flex;
		flex-direction: column;
		padding: 16px 0;
		border-bottom: 1px solid var(--faint);
	}
	.row.split {
		flex-direction: row;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.row.split > span {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name {
		font-size: 16px;
	}
	.received {
		color: var(--soft);
		text-decoration: line-through;
		text-decoration-thickness: 1px;
	}
	.meta {
		font-size: 14px;
		color: var(--soft);
	}
	.meta.big {
		font-size: 15px;
		margin: 0;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		border-radius: 999px;
		font: inherit;
		font-size: 15px;
		font-weight: 500;
		padding: 10px 18px;
		border: 1px solid transparent;
		cursor: pointer;
	}
	.btn.primary {
		background: var(--accent);
		color: var(--white);
	}
	.btn.ghost {
		background: transparent;
		color: var(--accent);
		border-color: var(--faint);
	}
	.btn.icon {
		padding: 10px;
	}
	.btn.quiet {
		background: var(--wash);
		color: var(--accent);
		padding: 6px 14px;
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
		padding: 12px 28px 16px;
	}
	.grid {
		list-style: none;
		margin: 0;
		padding: 0 24px;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 12px;
	}
	.person {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 20px 6px 16px;
		border-radius: 20px;
		background: var(--white);
		border: 1px solid var(--faint);
		text-align: center;
	}
	.person.you {
		background: transparent;
		border-style: dashed;
	}
	.avatar {
		width: 44px;
		height: 44px;
		border-radius: 999px;
		display: grid;
		place-items: center;
		background: var(--wash);
		color: var(--accent);
		font-weight: 500;
		font-size: 17px;
	}
	.person.you .avatar {
		background: transparent;
		border: 1px solid var(--faint);
		color: var(--soft);
	}
	.pname {
		font-size: 15px;
	}
	.pnote {
		font-size: 12px;
		color: var(--soft);
	}
	.actionbar {
		margin-top: auto;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 20px 12px 28px;
		border-top: 1px solid var(--faint);
	}
	.actions {
		display: flex;
		gap: 8px;
	}
	.kept {
		margin: 0 28px 8px;
		font-size: 13px;
		color: var(--soft);
	}
	.kept em {
		font-style: normal;
		color: var(--accent);
	}
	.fold {
		display: flex;
		align-items: center;
		gap: 4px;
		margin: 20px 28px 0;
		padding: 6px 0;
		background: none;
		border: 0;
		font: inherit;
		font-size: 13px;
		color: var(--soft);
		letter-spacing: 0.04em;
		cursor: pointer;
	}
	.tabbar {
		margin-top: auto;
		display: flex;
		background: var(--paper);
		border-top: 1px solid var(--faint);
		padding: 8px 0 18px;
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
		gap: 3px;
		font-size: 11px;
		color: var(--soft);
		position: relative;
	}
	.tab.on {
		color: var(--ink);
		font-weight: 500;
	}
	.tab.on::after {
		content: '';
		position: absolute;
		bottom: -8px;
		width: 4px;
		height: 4px;
		border-radius: 999px;
		background: var(--accent);
	}
	.dim {
		opacity: 0.5;
	}
	.scrim {
		position: absolute;
		inset: 0;
		background: rgb(29 27 38 / 0.28);
	}
	.sheet {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		background: var(--paper);
		border-radius: 24px 24px 0 0;
		padding: 10px 28px 28px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		box-shadow: 0 -12px 40px rgb(29 27 38 / 0.12);
	}
	.grab {
		width: 36px;
		height: 4px;
		border-radius: 999px;
		background: var(--faint);
		margin: 0 auto 8px;
	}
	.sheet-head {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		color: var(--soft);
	}
	.sheet h2 {
		margin: 0;
		font-size: 20px;
		font-weight: 500;
		color: var(--ink);
	}
	.notes {
		margin: 0;
		font-size: 15px;
	}
	.link {
		display: inline-flex;
		gap: 6px;
		align-items: center;
		color: var(--accent);
		font-size: 15px;
		text-decoration: underline;
		text-underline-offset: 3px;
		text-decoration-color: var(--faint);
	}
	.fine {
		margin: 0;
		text-align: center;
		font-size: 12px;
		color: var(--soft);
	}
	.toast {
		position: absolute;
		left: 20px;
		right: 20px;
		top: -64px;
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		padding: 12px 18px;
		border-radius: 999px;
		background: var(--ink);
		color: #f8f7fa;
		font-size: 14px;
		z-index: 2;
	}
	.toast button {
		background: none;
		border: 0;
		color: #cfc5ff; /* 9.6:1 on ink */
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
</style>
