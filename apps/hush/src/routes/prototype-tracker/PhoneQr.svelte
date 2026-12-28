<script>
	// PROTOTYPE chrome: scan to open this same page on a phone. Only on a
	// window wide enough to have room beside the page.
	import { page } from '$app/state';
	import qrcode from './qrcode.vendor.js';

	/** @type {{ lan: string | null }} */
	let { lan } = $props();
	const url = $derived(
		lan ? `http://${lan}:${page.url.port}${page.url.pathname}${page.url.search}` : null
	);
	const src = $derived.by(() => {
		if (!url) return null;
		const qr = qrcode(0, 'M');
		qr.addData(url);
		qr.make();
		return qr.createDataURL(8, 32);
	});
</script>

{#if src}
	<aside>
		<img {src} alt="QR code for {url}" />
		<b>Scan to open on your phone</b>
		<span>Same Wi-Fi as this Mac</span>
		<a href={url}>{url}</a>
	</aside>
{/if}

<style>
	aside {
		position: fixed;
		top: 60px;
		right: 24px;
		width: 220px;
		display: none;
		flex-direction: column;
		gap: 4px;
		padding: 12px;
		background: #000;
		color: #ff0;
		font: 500 12px/1.35 ui-monospace, Menlo, monospace;
		text-align: center;
	}
	img {
		width: 100%;
		image-rendering: pixelated;
		background: #fff;
	}
	a {
		color: #fff;
		word-break: break-all;
	}
	@media (min-width: 960px) {
		aside {
			display: flex;
		}
	}
</style>
