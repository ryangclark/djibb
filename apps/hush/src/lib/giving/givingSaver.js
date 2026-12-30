// @ts-check
/**
 * Writing to the Giving List (GH #226) so nothing is lost on the way:
 *
 * - One at a time, across screens, so quick taps and an Undo land in order.
 * - On its own hold on the Giving List, so leaving the screen part-way
 *   doesn't close it: closing a List drops work it hasn't sent.
 * - Only once this device's copy has loaded: until then a row that exists
 *   looks missing.
 *
 * Pure over its effects; `browser.js` binds them.
 */

import { claimStages, offListStageWrite, orderWrites, stageWrites } from './givingList.js';

/** @typedef {import('./stages.js').Stage} Stage */
/** @typedef {import('./givingList.js').StagedClaim} StagedClaim */
/**
 * @typedef {Pick<import('$lib/entities/EntitySubscriptions.svelte.js').EntityHandle,
 *   'entityId' | 'data' | 'sendNow' | 'release'> & { mutate: {
 *   archiveListItem: (args: any) => Promise<unknown>,
 *   createListItem: (args: any) => Promise<unknown>,
 *   reorderListItem: (args: any) => Promise<unknown>,
 *   unarchiveListItem: (args: any) => Promise<unknown>,
 *   setItemFields: (args: any) => Promise<unknown>
 * } }} WritableList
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
export function givingSaver({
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

	/** @param {WritableList} list */
	async function releaseWhenSent(list) {
		try {
			list.sendNow();
			await until(() => !hasUnsent(list.entityId), SEND_TIMEOUT_MS);
		} finally {
			list.release();
		}
	}

	/**
	 * @template T
	 * @param {() => Promise<WritableList>} openList The Giving List, checked
	 *   private just now, on a hold this releases.
	 * @param {(list: WritableList, now: Date) => Promise<T>} write Its writes,
	 *   made once the List has loaded.
	 * @returns {Promise<{ listId: string, value: T }>} Once it's on screen;
	 *   sending goes on after.
	 */
	function save(openList, write) {
		const run = last.then(async () => {
			const list = await openList();
			try {
				if (!(await until(() => Boolean(list.data[list.entityId]), LOAD_TIMEOUT_MS))) {
					throw new Error('The Giving List didn’t load');
				}
				return { listId: list.entityId, value: await write(list, new Date(now())) };
			} finally {
				void releaseWhenSent(list);
			}
		});
		last = run.catch(() => {});
		return run;
	}

	return { save };
}

/**
 * Create a row, or bring it back: one with this id may exist where this
 * device can't see it (`stageWrites`).
 *
 * @param {WritableList} list
 * @param {ReturnType<typeof import('./givingList.js').newGivingItem>} item
 */
async function ensureRow(list, item) {
	await list.mutate.createListItem({ item });
	await list.mutate.unarchiveListItem({ id: item.id });
}

/**
 * A claim's stage; `null` clears it. Answers with the one it replaced.
 *
 * @param {StagedClaim} claim
 * @param {Stage | null} stage
 */
export const claimStageWrite =
	(claim, stage) =>
	/** @param {WritableList} list @param {Date} now */
	async (list, now) => {
		const before = claimStages(list.data, list.entityId).get(claim.claimId) ?? null;
		const w = stageWrites(list.data, list.entityId, claim, stage, now);
		if (w) {
			await ensureRow(list, w.create);
			await list.mutate.setItemFields(w.set);
		}
		return before;
	};

/**
 * A new row whose id is new too: an off-list gift, or a person.
 *
 * @param {(listId: string, now: Date) => ReturnType<typeof import('./givingList.js').newGivingItem>} make
 */
export const newRowWrite =
	(make) =>
	/** @param {WritableList} list @param {Date} now */
	(list, now) =>
		list.mutate.createListItem({ item: make(list.entityId, now) });

/**
 * An off-list gift's stage; `null` puts back its "?".
 *
 * @param {string} id
 * @param {Stage | null} stage
 */
export const giftStageWrite =
	(id, stage) =>
	/** @param {WritableList} list */
	async (list) => {
		const w = offListStageWrite(list.data, id, stage);
		if (!w) throw new Error('That gift isn’t in the Giving List any more');
		await list.mutate.setItemFields(w);
	};

/**
 * Rows taken away. All or none: one that isn't here (this is a fresh List,
 * the old one no longer being private) must not read as removed.
 *
 * @param {string[]} ids
 */
export const removeWrite =
	(ids) =>
	/** @param {WritableList} list */
	async (list) => {
		if (ids.some((id) => !list.data[id])) throw new Error('Not in this Giving List');
		for (const id of ids) await list.mutate.archiveListItem({ id });
	};

/**
 * Removed rows put back, in the List they were removed from. This device may
 * no longer see them there, so it can't check for the rows themselves.
 *
 * @param {string[]} ids
 * @param {string} listId
 */
export const restoreWrite =
	(ids, listId) =>
	/** @param {WritableList} list */
	async (list) => {
		if (list.entityId !== listId) throw new Error('Removed from another Giving List');
		for (const id of ids) await list.mutate.unarchiveListItem({ id });
	};

/**
 * The giver's own order of people.
 *
 * @param {Parameters<typeof orderWrites>[2]} people
 */
export const orderWrite =
	(people) =>
	/** @param {WritableList} list @param {Date} now */
	async (list, now) => {
		const { create, move } = orderWrites(list.data, list.entityId, people, now);
		for (const item of create) await ensureRow(list, item);
		for (const m of move) await list.mutate.reorderListItem(m);
	};
