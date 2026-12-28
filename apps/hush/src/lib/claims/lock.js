// @ts-check
/**
 * The ✓ lock (Hush ADR 0005, GH #94, #115, #123): whether a giver's own
 * claims show on screen. A ✓ says *you* claimed it, which gives an
 * assignment away when a list is pulled up in front of family, so:
 *
 * - **hold** to peek; **slide up** to keep them on; **one press** while
 *   they're on hides them. A quick tap is a flash, then the hint.
 * - On a keyboard: hold `M` to peek, `Shift+M` to keep on (or off again).
 * - With a screen reader, a plain toggle (`toggle`).
 * - They start **off** in assigned Exchanges and on the Giving tab, **on**
 *   in open Exchanges (`default`). Until the Exchange's mode is known, off.
 * - **Auto-off** (Hush goes to the background, a few minutes idle) turns
 *   them off where they start off, ends a peek anywhere, and never turns
 *   them on. **Leaving** (another Exchange, another tab) forgets
 *   everything: one scope per Exchange, its people's lists included, and
 *   one for the Giving tab (`scopeOf`).
 *
 * Pure: the store (`lock.svelte.js`) holds the state. The Gifts
 * button (`GiftsButton.svelte`) turns presses into events, and
 * `ClaimsLock.svelte` keys. `LockAutoOff.svelte`, in the app shell so it
 * covers a scope's every screen, does idle and visibility.
 */

/** @typedef {'off' | 'peek' | 'on'} LockMode */

/**
 * @typedef {object} LockState
 * @property {string | null} scope Where it applies: `exchange:<suffix>` or `giving`.
 * @property {LockMode} mode
 * @property {'off' | 'on'} fallback Where they start in this scope: auto-off
 *   turns them off only where this is `off`.
 * @property {boolean} touched The giver has used the control in this scope,
 *   so a late `default` doesn't override them.
 * @property {boolean} hint Show "Hold to peek · slide up to keep on".
 */

/**
 * @typedef {{ type: 'enter', scope: string }
 *   | { type: 'default', scope: string, on: boolean }
 *   | { type: 'unhint' }
 *   | { type: 'hold' }
 *   | { type: 'release' }
 *   | { type: 'slide' }
 *   | { type: 'tap' }
 *   | { type: 'toggle' }
 *   | { type: 'auto-off' }
 *   | { type: 'leave' }} LockEvent
 */

/** How far up the Gifts button can ride, in px. */
export const RAIL = 52;
/** How far up counts as sliding it: they stay on from here. */
export const PIN_AT = 40;
/** A press shorter than this was a tap, not a look: it shows the hint. */
export const TAP_MS = 300;
/** "A few minutes idle" with them kept on (or a peek stuck on) turns them off. */
export const IDLE_MS = 3 * 60_000;
/** How long the "Hold to peek · slide up to keep on" hint stays. */
export const HINT_MS = 3_000;

/** @type {LockState} */
export const initialLock = Object.freeze({
	scope: null,
	mode: 'off',
	fallback: 'off',
	touched: false,
	hint: false
});

/**
 * @param {LockState} s
 * @param {LockEvent} e
 * @returns {LockState}
 */
export function lockReducer(s, e) {
	switch (e.type) {
		case 'enter':
			return e.scope === s.scope ? s : { ...initialLock, scope: e.scope };
		case 'default': {
			// Only for the scope it was meant for: a screen still closing
			// can't set the next one's default.
			if (e.scope !== s.scope) return s;
			const fallback = e.on ? 'on' : 'off';
			return s.touched ? { ...s, fallback } : { ...s, fallback, mode: fallback };
		}
		case 'hold':
			return s.mode === 'off' ? { ...s, mode: 'peek', touched: true, hint: false } : s;
		case 'release':
			return s.mode === 'peek' ? { ...s, mode: 'off' } : s;
		case 'slide':
			return { ...s, mode: 'on', touched: true, hint: false };
		case 'tap':
			return s.mode === 'off'
				? { ...s, hint: true, touched: true }
				: { ...s, mode: 'off', touched: true, hint: false };
		case 'toggle':
			return { ...s, mode: s.mode === 'off' ? 'on' : 'off', touched: true, hint: false };
		case 'auto-off':
			// Off where they start off; a peek ends anywhere; never turns on.
			return s.fallback === 'off' || s.mode === 'peek' ? { ...s, mode: 'off', hint: false } : s;
		case 'unhint':
			return s.hint ? { ...s, hint: false } : s;
		case 'leave':
			return initialLock;
	}
}

/** Whether the giver's own claims show. @param {LockState} s */
export const showing = (s) => s.mode !== 'off';

/**
 * The lock's scope for a path: each Exchange (its people's lists included)
 * is one, the Giving tab another, and anywhere else is none, so going there
 * locks again.
 *
 * @param {string} pathname
 * @returns {string | null}
 */
export function scopeOf(pathname) {
	const ex = /^\/exchanges\/([^/]+)(?:\/|$)/.exec(pathname);
	if (ex) return `exchange:${ex[1]}`;
	if (/^\/giving(?:\/|$)/.test(pathname)) return 'giving';
	return null;
}

/**
 * Whether a key press lands in something the person is typing into, so
 * `M` is a letter there: a form field, any editable content
 * (`contenteditable`, `plaintext-only` included: `isContentEditable`), or
 * an element in the role of one.
 *
 * @param {{ tagName?: string, isContentEditable?: boolean, role?: string | null } | null | undefined} el
 */
export function isField(el) {
	if (!el) return false;
	if (el.isContentEditable) return true;
	if (['INPUT', 'TEXTAREA', 'SELECT'].includes((el.tagName ?? '').toUpperCase())) return true;
	return ['textbox', 'searchbox', 'combobox'].includes(el.role ?? '');
}

/**
 * @typedef {object} KeyInput
 * @property {'keydown' | 'keyup'} type
 * @property {string} key
 * @property {boolean} shiftKey
 * @property {boolean} repeat
 * @property {boolean} modifier Ctrl, Alt or Meta held: someone's shortcut.
 * @property {boolean} inField Typing in a field.
 */

/**
 * The lock event for a key, or `null`: hold `M` to peek, `Shift+M` to keep
 * on. Letting go of `M` always counts (hiding never gives anything away).
 *
 * @param {KeyInput} k
 * @returns {LockEvent | null}
 */
export function keyEvent(k) {
	if (k.key.toLowerCase() !== 'm') return null;
	if (k.type === 'keyup') return { type: 'release' };
	if (k.repeat || k.modifier || k.inField) return null;
	return k.shiftKey ? { type: 'toggle' } : { type: 'hold' };
}
