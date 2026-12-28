<script>
	import { page } from '$app/state';
	import GiftsButton from '$lib/components/claims/GiftsButton.svelte';
	import { claimsLock } from '$lib/claims/lock.svelte.js';
	import IconUsersGroup from '@tabler/icons-svelte/icons/users-group';
	import IconGift from '@tabler/icons-svelte/icons/gift';
	import IconListCheck from '@tabler/icons-svelte/icons/list-check';
	import IconInbox from '@tabler/icons-svelte/icons/inbox';

	// The four tabs of Hush ADR 0005 (GH #122, #123), in that order. Look E
	// (GH #200): an ink pill floating over the page, the current tab in sun.
	// The ✓ lock's Gifts button sits beside it on screens that have the lock
	// (GH #232), and the tabs narrow to make room.
	const tabs = [
		{ href: '/exchanges', label: 'Exchanges', Icon: IconUsersGroup },
		{ href: '/giving', label: 'Giving', Icon: IconGift },
		{ href: '/my-list', label: 'My List', Icon: IconListCheck },
		{ href: '/inbox', label: 'Inbox', Icon: IconInbox }
	];
</script>

<div
	class="pointer-events-none fixed inset-x-0 bottom-0 z-10 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
>
	<div class="mx-auto flex max-w-[calc(28rem-1.5rem)] gap-2">
		<nav aria-label="Main" class="min-w-0 flex-1">
			<ul class="pointer-events-auto flex rounded-full bg-ink p-1.5">
				{#each tabs as { href, label, Icon } (href)}
					{@const current = page.url.pathname.startsWith(href)}
					<li class="flex-1">
						<a
							{href}
							aria-current={current ? 'page' : undefined}
							class={[
								'flex flex-col items-center gap-px rounded-full px-1 py-1.5 text-[11px] font-bold',
								current ? 'bg-sun text-ink' : 'text-on-ink'
							]}
						>
							<Icon size={22} stroke={2} aria-hidden="true" />
							{label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
		{#if claimsLock.offered}
			<div class="pointer-events-auto flex flex-none"><GiftsButton /></div>
		{/if}
	</div>
</div>
