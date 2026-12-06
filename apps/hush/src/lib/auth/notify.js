// @ts-check
/**
 * Plain notifications between Hush tabs, so open tabs react when this
 * browser signs in or out. They carry no token: the token is a cookie
 * every tab already shares. A tab ignores its own messages (a
 * BroadcastChannel delivers to every *other* channel object, including
 * another one in the same tab), so a tab never reacts to its own
 * sign-out by navigating away mid-wipe.
 */

export const CHANNEL = 'hush.auth';

/**
 * @typedef {{ type: 'signed-out' } | { type: 'signed-in', accountId: string }} Notification
 */

/**
 * @param {{ channelName?: string, senderId?: string }} [input]
 */
export function createNotifier({
	channelName = CHANNEL,
	senderId = globalThis.crypto?.randomUUID?.() ?? String(Math.random()).slice(2)
} = {}) {
	const available = () => typeof BroadcastChannel !== 'undefined';

	return {
		/** @param {Notification} notification */
		announce(notification) {
			if (!available()) return;
			const channel = new BroadcastChannel(channelName);
			channel.postMessage({ ...notification, from: senderId });
			channel.close();
		},

		/**
		 * @param {{ onSignedOut: () => void, onSignedIn: (accountId: string) => void }} handlers
		 * @returns {() => void} stop listening
		 */
		listen({ onSignedOut, onSignedIn }) {
			if (!available()) return () => {};
			const channel = new BroadcastChannel(channelName);
			channel.onmessage = (event) => {
				const message = event.data;
				if (!message || message.from === senderId) return;
				if (message.type === 'signed-out') onSignedOut();
				else if (message.type === 'signed-in' && typeof message.accountId === 'string') {
					onSignedIn(message.accountId);
				}
			};
			return () => channel.close();
		}
	};
}
