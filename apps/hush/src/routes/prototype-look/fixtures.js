// PROTOTYPE (GH #200), throwaway. Hard-coded, in-memory fixture data shared
// by every look-and-feel variant, so they differ only in the look.

export const exchange = {
	name: 'Sherman Holiday Exchange',
	year: 2026,
	date: 'December 24',
	shortDate: 'Dec 24',
	mode: 'Names drawn',
	// The "cells" token: a short code and a 4×4 pattern unique to this
	// Exchange, so you can tell at a glance which one you're in.
	code: 'SHR·26·4F7K',
	cells: [1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 1]
};

export const people = [
	{ id: 'p1', name: 'You', you: true, shared: true, note: 'List shared' },
	{ id: 'p2', name: 'Grandma', shared: true, note: 'See their list' },
	{ id: 'p3', name: 'Uncle Jim', shared: true, note: 'See their list' },
	{ id: 'p4', name: 'Mike', shared: false, note: 'No list yet' },
	{ id: 'p5', name: 'Priya', shared: true, note: 'See their list' }
];

export const myList = [
	{ id: 'm1', name: 'Merino wool scarf, charcoal', price: '$40', count: 1, links: 1 },
	{ id: 'm2', name: 'Gooseneck pour-over kettle', price: '$65', count: 1, links: 2 },
	{ id: 'm3', name: 'Paperback mysteries', price: '', count: null, links: 0 },
	{ id: 'm4', name: 'Fly-tying starter kit', price: '$30', count: 2, links: 1 },
	{ id: 'm5', name: 'Wool hiking socks', price: '$18', count: 3, links: 1, received: true }
];

export const theirList = {
	person: 'Grandma',
	wanted: [
		{ id: 't1', name: 'Bird feeder with a squirrel guard', price: '$45', count: 1, links: 1 },
		{ id: 't2', name: 'Large-print crossword books', price: '$12', count: 2, links: 1 },
		{ id: 't3', name: 'Gardening gloves, size S', price: '$25', count: 1, links: 0 },
		{ id: 't4', name: 'Photos of the grandkids', price: '', count: null, links: 0 }
	],
	taken: [
		{ id: 't5', name: 'Lavender hand cream', price: '$14', count: 1 },
		{ id: 't6', name: 'Loose-leaf tea sampler', price: '$22', count: 1 }
	]
};

export const sheetItem = {
	name: 'Bird feeder with a squirrel guard',
	price: '$45',
	count: 1,
	notes: 'The one that hangs, not the pole kind. Green or brown, please.',
	link: 'audubonshop.org'
};

/** "price · ×2 · 1 link", as the real rows show it. @param {{price?: string, count: number|null, links?: number}} item @param {string} [many] */
export function meta(item, many = 'as many as you like') {
	return [
		item.price,
		item.count === null ? many : item.count > 1 ? `×${item.count}` : '',
		item.links === 1 ? '1 link' : item.links && item.links > 1 ? `${item.links} links` : ''
	]
		.filter(Boolean)
		.join(' · ');
}

// Round 2 stress fixtures: a long Their list and a big people grid.
export const bigPeople = [
	{ id: 'q1', name: 'You', you: true, shared: true, note: 'List shared' },
	{ id: 'q2', name: 'Grandma', shared: true, note: 'See their list' },
	{ id: 'q3', name: 'Uncle Jim', shared: true, note: 'See their list' },
	{ id: 'q4', name: 'Mike', shared: false, note: 'No list yet' },
	{ id: 'q5', name: 'Priya', shared: true, note: 'See their list' },
	{ id: 'q6', name: 'Aunt Rosalind', shared: true, note: 'See their list' },
	{ id: 'q7', name: 'Theo', shared: true, note: 'See their list' },
	{ id: 'q8', name: 'Grandpa Walt', shared: false, note: 'No list yet' },
	{ id: 'q9', name: 'Bea', shared: true, note: 'See their list' },
	{ id: 'q10', name: 'Sam', shared: true, note: 'See their list' },
	{ id: 'q11', name: 'Lou', shared: false, note: 'Not joined yet' },
	{ id: 'q12', name: 'Marguerite', shared: true, note: 'See their list' }
];

export const longList = {
	person: 'Grandma',
	wanted: [
		{ id: 'l1', name: 'Bird feeder with a squirrel guard', price: '$45', count: 1, links: 1 },
		{ id: 'l2', name: 'Large-print crossword books', price: '$12', count: 2, links: 1 },
		{ id: 'l3', name: 'Gardening gloves, size S', price: '$25', count: 1, links: 0 },
		{ id: 'l4', name: 'Photos of the grandkids', price: '', count: null, links: 0 },
		{ id: 'l5', name: 'Slippers', price: '$30', count: 1, links: 1 },
		{ id: 'l6', name: 'The new Louise Penny hardback, if it’s out by then (otherwise any of the older ones she hasn’t read)', price: '$28', count: 1, links: 2 },
		{ id: 'l7', name: 'Tea towels', price: '', count: 3, links: 0 },
		{ id: 'l8', name: 'A nice pen', price: '$18', count: 1, links: 0 },
		{ id: 'l9', name: 'Heated throw blanket, the washable kind with the long cord', price: '$60', count: 1, links: 1 },
		{ id: 'l10', name: 'Jigsaw puzzle, 1000 pieces, not too much sky', price: '$22', count: 2, links: 1 },
		{ id: 'l11', name: 'Seeds: sweet peas, cosmos, zinnias', price: '$9', count: null, links: 0 },
		{ id: 'l12', name: 'Reading light', price: '$35', count: 1, links: 1 },
		{ id: 'l13', name: 'Coffee from that place in Duluth', price: '', count: 1, links: 1 },
		{ id: 'l14', name: 'Hand lotion (unscented)', price: '$11', count: 2, links: 0 },
		{ id: 'l15', name: 'Magnifying glass', price: '$15', count: 1, links: 0 },
		{ id: 'l16', name: 'Help hanging the porch lights', price: '', count: 1, links: 0 }
	],
	taken: [
		{ id: 'l17', name: 'Lavender hand cream', price: '$14', count: 1 },
		{ id: 'l18', name: 'Loose-leaf tea sampler', price: '$22', count: 1 },
		{ id: 'l19', name: 'Wool socks', price: '$18', count: 2 },
		{ id: 'l20', name: 'Bird identification book for the upper Midwest', price: '$24', count: 1 }
	]
};

export const variants = /** @type {const} */ ([
	{ key: 'A', name: 'Quiet' },
	{ key: 'B', name: 'Paper & ribbon' },
	{ key: 'C', name: 'Cells' },
	{ key: 'D', name: 'Playful' },
	{ key: 'E', name: 'Playful, calm lists' },
	{ key: 'F', name: 'Playful + cells stamp' },
	{ key: 'G', name: 'Cells on forest' },
	{ key: 'H', name: 'Cells on sage' }
]);
