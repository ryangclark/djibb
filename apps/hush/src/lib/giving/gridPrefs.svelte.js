// @ts-check
/**
 * How the Giving tab is set (GH #226): its view, and whether Prices and
 * Help are on. Off until asked for, and kept while Hush stays open, so
 * claiming something on a person's list and coming back changes nothing.
 */

/** @typedef {'everyone' | 'stage'} GridView */

export const gridPrefs = $state({
	view: /** @type {GridView} */ ('everyone'),
	/** Just this Exchange. */
	only: /** @type {string | null} */ (null),
	prices: false,
	help: false
});
