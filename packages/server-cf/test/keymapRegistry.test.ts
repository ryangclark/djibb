import { describe, it, expect } from 'vitest';

// D.7: keymap registry filtering + grouping. Pure helpers — the
// command palette filters this set, the cheatsheet groups it.

import {
    buildKeymapRegistry,
    filterPaletteBindings,
    groupByCategory,
} from '../../../apps/djibb-com/src/lib/keymap/registry.js';

function noopDeps() {
    return {
        openCheatsheet: () => {},
        openPalette: () => {},
        closeOverlays: () => {},
        archiveList: () => {},
        navigateToShare: () => {},
        undo: () => {},
        redo: () => {},
    };
}

describe('buildKeymapRegistry', () => {
    it('produces a non-empty list of bindings', () => {
        const r = buildKeymapRegistry(noopDeps());
        expect(r.length).toBeGreaterThan(10);
    });

    it('includes the load-bearing palette actions', () => {
        const r = buildKeymapRegistry(noopDeps());
        const labels = r.map((b) => b.label);
        expect(labels).toContain('Archive list');
        expect(labels).toContain('Open command palette');
        expect(labels).toContain('Show keyboard cheatsheet');
        expect(labels).toContain('Undo last action');
        expect(labels).toContain('Redo last undone action');
    });

    it('Navigation bindings are informational (null action)', () => {
        const r = buildKeymapRegistry(noopDeps());
        const nav = r.filter((b) => b.category === 'Navigation');
        expect(nav.length).toBeGreaterThan(0);
        for (const b of nav) {
            expect(b.action).toBeNull();
        }
    });

    it('List-level bindings carry an action', () => {
        const r = buildKeymapRegistry(noopDeps());
        const list = r.filter((b) => b.category === 'List');
        expect(list.length).toBeGreaterThan(0);
        for (const b of list) {
            expect(typeof b.action).toBe('function');
        }
    });
});

// GH #98 follow-up: a checker must not be offered edit-only commands in
// the palette or cheatsheet. The verbs themselves no-op; this keeps them
// off the menu too.
describe('buildKeymapRegistry by capability', () => {
    const labels = (capabilities: {
        canEdit: boolean;
        canCheck: boolean;
        canAppend: boolean;
    }) =>
        buildKeymapRegistry({ ...noopDeps(), capabilities }).map(
            b => `${b.category}:${b.label}`,
        );

    const EDIT_ONLY = [
        'Item:Archive (undo restores)',
        'Item:Reorder within parent',
        'Item:Open edit panel',
        'Group:Check all items in group',
        'List:Archive list',
    ];

    it('leaves edit-only bindings out for a checker, keeping check-off and append', () => {
        const r = labels({ canEdit: false, canCheck: true, canAppend: true });
        for (const l of EDIT_ONLY) expect(r).not.toContain(l);
        expect(r).toContain('Item:Toggle value (min ↔ target)');
        expect(r).toContain('Item:Step value up');
        expect(r).toContain('Creation:New item (inline)');
        expect(r).toContain('List:Share');
        expect(r).toContain('List:Undo last action');
    });

    it('leaves check-off and append bindings out for a viewer', () => {
        const r = labels({ canEdit: false, canCheck: false, canAppend: false });
        expect(r).not.toContain('Item:Toggle value (min ↔ target)');
        expect(r).not.toContain('Item:Step value down');
        expect(r).not.toContain('Creation:New item (inline)');
        expect(r).toContain('Navigation:Cursor down');
    });

    it('offers everything to an editor, and when capabilities are omitted', () => {
        const all = buildKeymapRegistry(noopDeps()).length;
        expect(labels({ canEdit: true, canCheck: true, canAppend: true })).toHaveLength(all);
        for (const l of EDIT_ONLY) {
            expect(buildKeymapRegistry(noopDeps()).map(b => `${b.category}:${b.label}`)).toContain(l);
        }
    });
});

describe('filterPaletteBindings', () => {
    const reg = buildKeymapRegistry(noopDeps());

    it('empty query → all actionable (action != null)', () => {
        const out = filterPaletteBindings(reg, '');
        expect(out.length).toBeGreaterThan(0);
        for (const b of out) {
            expect(b.action).not.toBeNull();
        }
    });

    it('skips informational entries even on empty query', () => {
        const out = filterPaletteBindings(reg, '');
        for (const b of out) {
            expect(b.category).not.toBe('Navigation');
        }
    });

    it('substring on label', () => {
        const out = filterPaletteBindings(reg, 'archive');
        expect(out.map((b) => b.label)).toContain('Archive list');
    });

    it('substring on category', () => {
        const out = filterPaletteBindings(reg, 'list');
        expect(out.length).toBeGreaterThan(0);
        // All matches are actionable
        for (const b of out) expect(b.action).not.toBeNull();
    });

    it('case-insensitive', () => {
        const lo = filterPaletteBindings(reg, 'archive');
        const up = filterPaletteBindings(reg, 'ARCHIVE');
        expect(up.map((b) => b.label)).toEqual(lo.map((b) => b.label));
    });

    it('no match → empty', () => {
        expect(filterPaletteBindings(reg, 'qwertyzzz')).toEqual([]);
    });

    it('whitespace-only query treated as empty', () => {
        const out = filterPaletteBindings(reg, '   ');
        expect(out.length).toBeGreaterThan(0);
    });
});

describe('groupByCategory', () => {
    const reg = buildKeymapRegistry(noopDeps());

    it('preserves registry order across categories', () => {
        const groups = groupByCategory(reg);
        const cats = groups.map(([c]) => c);
        // First category should match the first binding's category
        expect(cats[0]).toBe(reg[0]!.category);
    });

    it('every binding lands in exactly one group', () => {
        const groups = groupByCategory(reg);
        const total = groups.reduce((acc, [, items]) => acc + items.length, 0);
        expect(total).toBe(reg.length);
    });

    it('categories are unique', () => {
        const groups = groupByCategory(reg);
        const cats = groups.map(([c]) => c);
        expect(new Set(cats).size).toBe(cats.length);
    });
});
