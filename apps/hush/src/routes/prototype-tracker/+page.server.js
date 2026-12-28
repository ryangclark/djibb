// PROTOTYPE, throwaway: this machine's address on the Wi-Fi, for the QR code.
import { dev } from '$app/environment';
import { networkInterfaces } from 'node:os';

export function load() {
	if (!dev) return { lan: null };
	const found = Object.entries(networkInterfaces())
		.flatMap(([name, list]) => (list ?? []).map((a) => ({ name, ...a })))
		.filter((a) => a.family === 'IPv4' && !a.internal);
	// en*: Wi-Fi or Ethernet, before any VPN.
	return { lan: (found.find((a) => a.name.startsWith('en')) ?? found[0])?.address ?? null };
}
