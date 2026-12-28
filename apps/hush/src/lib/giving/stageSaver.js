// @ts-check
/**
 * Saving a claim's stage (GH #226) so it can't be lost on the way:
 *
 * - One at a time, across screens, so quick taps and an Undo land in order.
 * - On its own hold on the Giving List, so leaving the screen part-way
 *   doesn't close it: closing a List drops work it hasn't sent.
 * - Only once this device's copy has loaded: until then a row that exists
 *   looks missing.
 *
 * Pure over its effects; `browser.js` binds them.
 */

import { claimStages, stageWrites } from './givingList.js';

/** @typedef {import('./stages.js').Stage} Stage */
/** @typedef {import('./givingList.js').StagedClaim} StagedClaim */
/**
 * @typedef {Pick<import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle,
 *   'entityId' | 'data' | 'sendNow' | 'release'> & { mutate: {
 *   createListItem: (args: any) => Promise<unknown>,
 *   unarchiveListItem: (args: any) => Promise<unknown>,
 *   setItemFields: (args: any) => Promise<unknown>
 * } }} StageList
 */

/** How long to wait for the Giving List's own copy to load. */
export const LOAD_TIMEOUT_MS = 10_000;
/** How long to hold it open for djibb to take the change. */
export const SEND_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

/**
 * @param {object} deps
 * @param {(listId: string) => boolean} deps.hasUnsent This device has work
 *   for the List that djibb hasn't taken.
 * @param {(ms: number) => Promise<void>} [deps.sleep]
 * @param {() => number} [deps.now]
 */
export function stageSaver({
	hasUnsent,
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	now = Date.now
}) {
	/** @type {Promise<unknown>} */
	let last = Promise.resolve();

	/** @param {() => boolean} done @param {number} ms */
	async function until(done, ms) {
		const deadline = now() + ms;
		while (!done()) {
			if (now() >= deadline) return false;
			await sleep(POLL_MS);
		}
		return true;
	}

	/** @param {StageList} list */
	async function releaseWhenSent(list) {
		try {
			list.sendNow();
			await until(() => !hasUnsent(list.entityId), SEND_TIMEOUT_MS);
		} finally {
			list.release();
		}
	}

	/**
	 * @param {() => Promise<StageList>} openList The Giving List, checked
	 *   private just now, on a hold this releases.
	 * @param {StagedClaim} claim
	 * @param {Stage | null} stage `null` clears it.
	 * @returns {Promise<{ listId: string, before: Stage | null }>} Once it's
	 *   on screen; sending goes on after. `before`: what it replaced.
	 */
	function save(openList, claim, stage) {
		const run = last.then(async () => {
			const list = await openList();
			try {
				if (!(await until(() => Boolean(list.data[list.entityId]), LOAD_TIMEOUT_MS))) {
					throw new Error('The Giving List didn’t load');
				}
				const before = claimStages(list.data, list.entityId).get(claim.claimId) ?? null;
				const w = stageWrites(list.data, list.entityId, claim, stage, new Date(now()));
				if (w) {
					await list.mutate.createListItem({ item: w.create });
					await list.mutate.unarchiveListItem({ id: w.create.id });
					await list.mutate.setItemFields(w.set);
				}
				return { listId: list.entityId, before };
			} finally {
				void releaseWhenSent(list);
			}
		});
		last = run.catch(() => {});
		return run;
	}

	return { save };
}
