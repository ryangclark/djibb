<script>
	/**
	 * The Gifts button, named in a sentence: "hold [padlock] Gifts to peek".
	 * The padlock is `LockEye`'s outline without the eye, which is too fine to
	 * read at text size. The button is for pointers only, so a screen reader
	 * also hears the name of the switch it can use (`ClaimsLock`).
	 */
</script>

<b class="font-extrabold whitespace-nowrap text-ink"
	><svg
		viewBox="0 0 28 28"
		class="mr-[0.2em] inline-block size-[1.1em] align-[-0.12em]"
		fill="none"
		stroke="currentColor"
		stroke-width="3.5"
		stroke-linecap="round"
		aria-hidden="true"
		data-gifts-cue
		><path d="M7.5 13 V7.9 a6.5 6.5 0 0 1 13 0 V13" /><rect
			x="3"
			y="11.5"
			width="22"
			height="16"
			rx="3.6"
			fill="currentColor"
			stroke="none"
		/></svg
	>Gifts</b
><span class="sr-only">{' (or use the “Show your gifts” switch)'}</span>
