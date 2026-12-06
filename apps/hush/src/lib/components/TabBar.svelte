<script>
	import { page } from '$app/state';
	import IconUsersGroup from '@tabler/icons-svelte/icons/users-group';
	import IconGift from '@tabler/icons-svelte/icons/gift';
	import IconListCheck from '@tabler/icons-svelte/icons/list-check';
	import IconInbox from '@tabler/icons-svelte/icons/inbox';

	// The four tabs of Hush ADR 0005 (GH #122, #123), in that order.
	const tabs = [
		{ href: '/exchanges', label: 'Exchanges', Icon: IconUsersGroup },
		{ href: '/giving', label: 'Giving', Icon: IconGift },
		{ href: '/my-list', label: 'My List', Icon: IconListCheck },
		{ href: '/inbox', label: 'Inbox', Icon: IconInbox }
	];
</script>

<nav
	aria-label="Main"
	class="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-white pb-[env(safe-area-inset-bottom)]"
>
	<ul class="mx-auto flex max-w-md">
		{#each tabs as { href, label, Icon } (href)}
			{@const current = page.url.pathname.startsWith(href)}
			<li class="flex-1">
				<a
					{href}
					aria-current={current ? 'page' : undefined}
					class={[
						'flex flex-col items-center gap-0.5 px-1 pt-2 pb-3 text-xs',
						current ? 'font-bold text-accent' : 'text-soft'
					]}
				>
					<Icon size={24} stroke={current ? 2 : 1.5} aria-hidden="true" />
					{label}
				</a>
			</li>
		{/each}
	</ul>
</nav>
