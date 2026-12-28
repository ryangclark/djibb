// @ts-check
import { describe, expect, it } from 'vitest';
import { initialLock, isField, keyEvent, lockReducer, scopeOf, showing } from './lock.js';

/** @param {import('./lock.js').LockEvent[]} events */
const run = (events, from = initialLock) => events.reduce(lockReducer, from);

const S = 'exchange:abc';
const assigned = run([{ type: 'enter', scope: S }, { type: 'default', scope: S, on: false }]);
const open = run([{ type: 'enter', scope: S }, { type: 'default', scope: S, on: true }]);

describe('the ✓ lock', () => {
	it('starts off in an assigned Exchange and on in an open one', () => {
		expect(showing(assigned)).toBe(false);
		expect(showing(open)).toBe(true);
	});

	it('is off until the Exchange’s mode is known', () => {
		expect(showing(run([{ type: 'enter', scope: 'exchange:abc' }]))).toBe(false);
	});

	it('hold peeks, and letting go hides again', () => {
		const held = lockReducer(assigned, { type: 'hold' });
		expect(held.mode).toBe('peek');
		expect(showing(held)).toBe(true);
		expect(lockReducer(held, { type: 'release' }).mode).toBe('off');
	});

	it('sliding up keeps it on, past letting go', () => {
		const kept = run([{ type: 'hold' }, { type: 'slide' }, { type: 'release' }], assigned);
		expect(kept.mode).toBe('on');
	});

	it('one tap on the lit control turns it off', () => {
		const kept = run([{ type: 'hold' }, { type: 'slide' }, { type: 'release' }], assigned);
		expect(lockReducer(kept, { type: 'tap' }).mode).toBe('off');
		expect(lockReducer(open, { type: 'tap' }).mode).toBe('off');
	});

	it('a tap while off shows the hint and nothing else', () => {
		const tapped = lockReducer(assigned, { type: 'tap' });
		expect(tapped.mode).toBe('off');
		expect(tapped.hint).toBe(true);
		expect(lockReducer(tapped, { type: 'hold' }).hint).toBe(false);
	});

	it('a quick tap on the button is a flash, then the hint', () => {
		const tapped = run([{ type: 'hold' }, { type: 'release' }, { type: 'tap' }], assigned);
		expect(tapped.mode).toBe('off');
		expect(tapped.hint).toBe(true);
	});

	it('the plain toggle (screen reader, Shift+M) turns it on and off', () => {
		const on = lockReducer(assigned, { type: 'toggle' });
		expect(on.mode).toBe('on');
		expect(lockReducer(on, { type: 'toggle' }).mode).toBe('off');
	});

	it('auto-off turns kept-on ✓s off where they start off, and never turns any on', () => {
		const kept = lockReducer(assigned, { type: 'toggle' });
		expect(lockReducer(kept, { type: 'auto-off' }).mode).toBe('off');
		// An open Exchange: on is the default, so it stays; off stays off.
		expect(lockReducer(open, { type: 'auto-off' }).mode).toBe('on');
		const hidden = lockReducer(open, { type: 'tap' });
		expect(lockReducer(hidden, { type: 'auto-off' }).mode).toBe('off');
		expect(lockReducer(lockReducer(hidden, { type: 'hold' }), { type: 'auto-off' }).mode).toBe('off');
	});

	it('a late default never overrides what the giver chose', () => {
		const chose = run([
			{ type: 'enter', scope: S },
			{ type: 'toggle' },
			{ type: 'default', scope: S, on: false }
		]);
		expect(chose.mode).toBe('on');
		// …but it is what auto-off goes back to.
		expect(lockReducer(chose, { type: 'auto-off' }).mode).toBe('off');
	});

	it('a default for another scope (a screen still closing) changes nothing', () => {
		const giving = run([{ type: 'enter', scope: 'giving' }]);
		expect(lockReducer(giving, { type: 'default', scope: S, on: true })).toBe(giving);
	});

	it('the hint goes away on its own (unhint)', () => {
		const tapped = lockReducer(assigned, { type: 'tap' });
		expect(lockReducer(tapped, { type: 'unhint' }).hint).toBe(false);
		expect(lockReducer(tapped, { type: 'unhint' }).mode).toBe('off');
	});

	it('entering the same scope keeps it; another scope starts over, off', () => {
		const kept = lockReducer(assigned, { type: 'toggle' });
		expect(lockReducer(kept, { type: 'enter', scope: 'exchange:abc' }).mode).toBe('on');
		const elsewhere = lockReducer(kept, { type: 'enter', scope: 'giving' });
		expect(elsewhere.mode).toBe('off');
		expect(elsewhere.scope).toBe('giving');
	});

	it('leaving forgets everything', () => {
		const kept = lockReducer(assigned, { type: 'toggle' });
		expect(lockReducer(kept, { type: 'leave' })).toEqual(initialLock);
	});
});

describe('scopeOf', () => {
	it('is one scope per Exchange, its people included, and one for Giving', () => {
		expect(scopeOf('/exchanges/abc')).toBe('exchange:abc');
		expect(scopeOf('/exchanges/abc/people/xyz')).toBe('exchange:abc');
		expect(scopeOf('/giving')).toBe('giving');
		expect(scopeOf('/exchanges')).toBe(null);
		expect(scopeOf('/my-list')).toBe(null);
	});
});

describe('keyEvent', () => {
	/** @returns {import('./lock.js').KeyInput} */
	const key = (/** @type {Partial<import('./lock.js').KeyInput>} */ o) => ({
		type: 'keydown',
		key: 'm',
		shiftKey: false,
		repeat: false,
		modifier: false,
		inField: false,
		...o
	});

	it('M held peeks, M let go hides', () => {
		expect(keyEvent(key({}))).toEqual({ type: 'hold' });
		expect(keyEvent(key({ type: 'keyup' }))).toEqual({ type: 'release' });
	});

	it('Shift+M keeps it on (and off again)', () => {
		expect(keyEvent(key({ key: 'M', shiftKey: true }))).toEqual({ type: 'toggle' });
	});

	it('ignores repeats, other keys, shortcuts and typing', () => {
		expect(keyEvent(key({ repeat: true }))).toBe(null);
		expect(keyEvent(key({ key: 'n' }))).toBe(null);
		expect(keyEvent(key({ modifier: true }))).toBe(null);
		expect(keyEvent(key({ inField: true }))).toBe(null);
		expect(keyEvent(key({ type: 'keyup', inField: true }))).toEqual({ type: 'release' });
	});
});

describe('isField', () => {
	it('is any form field, editable content (plaintext-only too), or a textbox role', () => {
		expect(isField({ tagName: 'INPUT' })).toBe(true);
		expect(isField({ tagName: 'textarea' })).toBe(true);
		expect(isField({ tagName: 'SELECT' })).toBe(true);
		expect(isField({ tagName: 'DIV', isContentEditable: true })).toBe(true);
		expect(isField({ tagName: 'DIV', role: 'textbox' })).toBe(true);
		expect(isField({ tagName: 'DIV', role: 'searchbox' })).toBe(true);
		expect(isField({ tagName: 'BUTTON' })).toBe(false);
		expect(isField(null)).toBe(false);
	});
});
