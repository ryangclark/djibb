// @ts-check
import { tokenStore } from '$lib/auth/browser.js';
import { HushServiceClient } from './HushServiceClient.js';

/** The Hush service, called with this tab's djibb token. */
export const hushService = new HushServiceClient({
	getToken: () => tokenStore.read()?.token ?? null
});
