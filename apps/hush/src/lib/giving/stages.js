// @ts-check
/**
 * A gift's stage in the giver's own gift tracker (GH #226): planned →
 * bought → arrived → wrapped → given. Private to the giver: it lives on
 * their Giving List and changes nothing in Claims(W), so to everyone else
 * a claim is still only claimed, then given once the occasion is over.
 */

/** @typedef {'planned' | 'bought' | 'arrived' | 'wrapped' | 'given'} Stage */

/** In order. @type {readonly Stage[]} */
export const STAGES = ['planned', 'bought', 'arrived', 'wrapped', 'given'];

/** @type {Record<Stage, string>} */
export const STAGE_LABEL = {
	planned: 'Planned',
	bought: 'Bought',
	arrived: 'Arrived',
	wrapped: 'Wrapped',
	given: 'Given'
};

/** @param {unknown} v @returns {v is Stage} */
export const isStage = (v) => STAGES.includes(/** @type {Stage} */ (v));

/**
 * The stage one tap moves a gift to; Given goes round to Planned.
 *
 * @param {Stage} stage
 */
export const nextStage = (stage) => STAGES[(STAGES.indexOf(stage) + 1) % STAGES.length];

/**
 * The stage a claim reads at: the giver's own once they've set one, else
 * given when the occasion is over (GH #112), else planned. So a gift
 * marked Bought that's still in the cupboard after the party stays Bought.
 *
 * @param {Stage | null | undefined} set
 * @param {string} status The claim's own state, from `giverView`.
 * @returns {Stage}
 */
export const stageOf = (set, status) => set ?? (status === 'given' ? 'given' : 'planned');
