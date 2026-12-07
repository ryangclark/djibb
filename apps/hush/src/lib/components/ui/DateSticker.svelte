<script>
	/**
	 * The "DEC 24" sticker (look E, GH #200): a tilted round sun sticker
	 * with an Exchange's day. `date` is the Exchange's `YYYY-MM-DD`, read as
	 * a calendar day (no time zone shift). It says the full date to screen
	 * readers unless `decorative`, for when the text beside it already does.
	 *
	 * @type {{ date: string, decorative?: boolean }}
	 */
	let { date, decorative = false } = $props();

	const day = $derived.by(() => {
		const [y, m, d] = date.split('-').map(Number);
		if (!y || !m || !d) return null;
		const at = new Date(Date.UTC(y, m - 1, d));
		/** @param {Intl.DateTimeFormatOptions} options */
		const format = (options) => at.toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
		return {
			month: format({ month: 'short' }).replace('.', '').toUpperCase(),
			day: String(d),
			full: format({ month: 'long', day: 'numeric' })
		};
	});
</script>

{#if day}
	<time
		datetime={date}
		class="flex size-15 flex-none rotate-[8deg] flex-col items-center justify-center rounded-full edge-chunky bg-sun leading-none text-ink"
		aria-hidden={decorative ? 'true' : undefined}
	>
		<span class="text-xs font-bold" aria-hidden="true">{day.month}</span>
		<span class="text-[23px] font-extrabold" aria-hidden="true">{day.day}</span>
		<span class="sr-only">{day.full}</span>
	</time>
{/if}
