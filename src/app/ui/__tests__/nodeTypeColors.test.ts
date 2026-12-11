/**
 * Colour-coded node types: the colour module is the single source of truth,
 * so these are the guards that keep it honest —
 *  (a) COMPLETENESS: every category the real catalog offers is mapped (not
 *      silently falling back to a hash colour), so a new catalog category
 *      cannot ship uncoloured;
 *  (b) the fallback is deterministic (same name → same colour);
 *  (c) every colour is safe if it ever ends up behind text (>= 4.5:1);
 * plus the canvas derivation (node instance → category) and the emitted
 * stylesheet that lets node views which never import this module still paint.
 */
import { describe, expect, it } from 'vitest';
import {
    NODE_CATEGORY_COLORS,
    NODE_CATEGORY_NEUTRAL,
    NODE_CATEGORY_STYLE_ID,
    NODE_CATEGORY_TINTS,
    NODE_CATEGORY_TINT_VAR,
    UNKNOWN_CATEGORY,
    categoryColor,
    categoryTint,
    fallbackColorFor,
    installNodeCategoryStyles,
    isMappedCategory,
    nodeCategory,
    nodeCategoryStylesheet,
    paletteItemCategory,
    paletteItemColor,
    tintColor,
} from '../nodeTypeColors';
import { buildPaletteInsertables, createNodeFromCatalogEntry } from '../../rete/catalog-node-factory';
import { defaultCatalog } from '../../onshape/catalog/spec-catalog';
import { FunctionNode } from '../../rete/nodes/functionnode';
import { CustomFeatureNode } from '../../rete/nodes/customfeaturenode';
import { ArrayLiteralNode } from '../../rete/nodes/arraynodes';
import { MathExpressionNode } from '../../rete/nodes/mathexpressionnode';

// --- WCAG 2.1 relative luminance / contrast (same maths the QA harness uses;
// qa/harness/defect-checks.mjs around its palette contrast check). ---
function rgbOf(hex: string): { r: number; g: number; b: number } {
    const clean = hex.replace('#', '');
    return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16),
    };
}
function luminance(hex: string): number {
    const { r, g, b } = rgbOf(hex);
    const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

const WHITE = '#ffffff';

describe('nodeTypeColors: every palette category is mapped (completeness)', () => {
    const insertables = buildPaletteInsertables(defaultCatalog.entries, [{ id: 'g1', name: 'My group' }]);
    const categories = [...new Set(insertables.map((item) => item.category))].sort();

    it('builds a non-empty set of categories from the real catalog', () => {
        expect(insertables.length).toBeGreaterThan(300);
        expect(categories.length).toBeGreaterThan(4);
        // Sanity-check the sources the map must cover.
        for (const expected of ['Modeling', 'Math', 'Utilities', 'Onshape features', 'Array', 'Utility', 'Group instance']) {
            expect(categories).toContain(expected);
        }
    });

    it('maps a colour for every category the palette can produce', () => {
        const unmapped = categories.filter((category) => !isMappedCategory(category));
        expect(unmapped, `catalog categories with no mapped colour: ${unmapped.join(', ')}`).toEqual([]);
        for (const category of categories) {
            try {
                expect(NODE_CATEGORY_COLORS[category]).toMatch(/^#[0-9a-f]{6}$/i);
            } catch {
                throw new Error(`category "${category}" has no mapped colour — add it to NODE_CATEGORY_COLORS`);
            }
            expect(categoryColor(category)).toBe(NODE_CATEGORY_COLORS[category]);
            expect(categoryColor(category)).not.toBe(fallbackColorFor(category));
        }
    });

    it('keeps the palette resolver and the colour in step', () => {
        for (const item of insertables.slice(0, 40)) {
            expect(paletteItemCategory(item)).toBe(item.category);
            expect(paletteItemColor(item)).toBe(categoryColor(item.category));
        }
        expect(paletteItemCategory(null)).toBe(UNKNOWN_CATEGORY);
        expect(paletteItemCategory({ category: '  ' })).toBe(UNKNOWN_CATEGORY);
    });
});

describe('nodeTypeColors: deterministic fallback', () => {
    it('hashes an unknown category to the same colour every time', () => {
        const first = fallbackColorFor('Warp Drive');
        const second = fallbackColorFor('Warp Drive');
        expect(first).toBe(second);
        expect(first).toMatch(/^#[0-9a-f]{6}$/i);
        expect(categoryColor('Warp Drive')).toBe(first);
    });

    it('gives different names different colours', () => {
        const seen = new Set(['Warp Drive', 'Teleporter', 'Replicator', 'Holodeck'].map((n) => fallbackColorFor(n)));
        expect(seen.size).toBe(4);
    });

    it('never overrides an explicitly mapped category with the fallback', () => {
        for (const category of Object.keys(NODE_CATEGORY_COLORS)) {
            expect(isMappedCategory(category)).toBe(true);
            expect(categoryColor(category)).toBe(NODE_CATEGORY_COLORS[category]);
        }
    });
});

describe('nodeTypeColors: colours are safe behind text (>= 4.5:1)', () => {
    it('every mapped colour reaches 4.5:1 against white text', () => {
        const failures = Object.entries(NODE_CATEGORY_COLORS)
            .map(([category, colour]) => ({ category, colour, ratio: contrast(colour, WHITE) }))
            .filter((row) => row.ratio < 4.5);
        expect(failures, failures.map((f) => `${f.category} ${f.colour} ${f.ratio.toFixed(2)}:1`).join(' | ')).toEqual([]);
    });

    it('the neutral default reaches 4.5:1 against white text', () => {
        expect(contrast(NODE_CATEGORY_NEUTRAL, WHITE)).toBeGreaterThanOrEqual(4.5);
    });

    it('every fallback hue reaches 4.5:1 against white text (all 360 hues)', () => {
        // The fallback pins S=60% / L=28%; sweep a name per hue bucket so a
        // future tweak to either constant fails here rather than on screen.
        const worst = { name: '', colour: '', ratio: Infinity };
        for (let i = 0; i < 720; i += 1) {
            const name = `unknown-category-${i}`;
            const colour = fallbackColorFor(name);
            const ratio = contrast(colour, WHITE);
            if (ratio < worst.ratio) Object.assign(worst, { name, colour, ratio });
        }
        expect(worst.ratio, `worst fallback ${worst.colour} (${worst.name}) at ${worst.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    });

    it('every mapped category has its own colour (no duplicates)', () => {
        const colours = Object.values(NODE_CATEGORY_COLORS).map((colour) => colour.toLowerCase());
        expect(new Set(colours).size).toBe(colours.length);
        expect(colours).not.toContain(NODE_CATEGORY_NEUTRAL.toLowerCase());
    });
});

describe('nodeCategory: derived from the node instance (no schema change)', () => {
    const entryNamed = (name: string) => {
        const entry = defaultCatalog.entries.find((e) => e.name === name && e.nodeable);
        if (entry == null) throw new Error(`no nodeable catalog entry named ${name}`);
        return entry;
    };

    it('reads the catalog category of a FunctionNode', () => {
        const value = defaultCatalog.entries.find((e) => e.kind === 'value' && e.nodeable && e.category === 'Math');
        expect(value).toBeDefined();
        const node = createNodeFromCatalogEntry(value!) as FunctionNode;
        expect(node).toBeInstanceOf(FunctionNode);
        expect(nodeCategory(node)).toBe('Math');
        expect(categoryColor(nodeCategory(node))).toBe(NODE_CATEGORY_COLORS.Math);
    });

    it('reads the catalog category of a FunctionNode from a non-Math category', () => {
        const value = defaultCatalog.entries.find((e) => e.kind === 'value' && e.nodeable && e.category === 'Modeling');
        expect(value).toBeDefined();
        const node = createNodeFromCatalogEntry(value!) as FunctionNode;
        expect(node).toBeInstanceOf(FunctionNode);
        expect(nodeCategory(node)).toBe('Modeling');
    });

    it('reads the catalog category of a CustomFeatureNode (chamfer is Onshape features)', () => {
        const entry = entryNamed('chamfer');
        const node = createNodeFromCatalogEntry(entry) as CustomFeatureNode;
        expect(node).toBeInstanceOf(CustomFeatureNode);
        expect(nodeCategory(node)).toBe(entry.category);
        expect(nodeCategory(node)).toBe('Onshape features');
    });

    it('treats a curated utility node as Utility (no catalog entry exists)', () => {
        // Mirror of the shape editorbase's utility nodes have: `type` +
        // `utilityId`, no functionName match in the catalog.
        expect(nodeCategory({ type: 'function', utilityId: 'uvx', functionName: 'uvx' })).toBe('Utility');
    });

    it('maps the non-catalog node types', () => {
        expect(nodeCategory(new ArrayLiteralNode())).toBe('Array');
        expect(nodeCategory(new MathExpressionNode('a + 1'))).toBe('Math');
        expect(nodeCategory({ type: 'group-instance' })).toBe('Group instance');
        expect(nodeCategory({ type: 'group-input' })).toBe('Group instance');
        expect(nodeCategory({ type: 'group-output' })).toBe('Group instance');
        expect(nodeCategory({ type: 'frame' })).toBe('Frame');
        // #99: authored feature = Definition (its own hue), distinct from a
        // library CustomFeatureNode ('Onshape features', purple).
        expect(nodeCategory({ type: 'define-feature' })).toBe('Definition');
        expect(nodeCategory({ type: 'output-feature' })).toBe('Definition');
        expect(nodeCategory({ type: 'define-feature' })).not.toBe(nodeCategory({ type: 'CustomFeature' }));
        expect(categoryColor('Definition')).toBe(NODE_CATEGORY_COLORS.Definition);
        expect(NODE_CATEGORY_COLORS.Definition).not.toBe(NODE_CATEGORY_COLORS['Onshape features']);
    });

    it('falls back deterministically for an unknown node', () => {
        expect(nodeCategory(null)).toBe(UNKNOWN_CATEGORY);
        expect(nodeCategory({ type: 'mystery-box' })).toBe(UNKNOWN_CATEGORY);
        expect(nodeCategory({ type: 'mystery-box' })).toBe(nodeCategory({ type: 'mystery-box' }));
        expect(categoryColor(nodeCategory({ type: 'mystery-box' }))).toBe(fallbackColorFor(UNKNOWN_CATEGORY));
    });

    it('agrees with the palette for the same node type', () => {
        const entry = entryNamed('chamfer');
        const node = createNodeFromCatalogEntry(entry) as CustomFeatureNode;
        const paletteItem = buildPaletteInsertables(defaultCatalog.entries, [])
            .find((item) => item.entry?.key === entry.key);
        expect(paletteItem).toBeDefined();
        expect(paletteItemColor(paletteItem)).toBe(categoryColor(nodeCategory(node)));
    });
});

describe('nodeCategory tints (#99): dark title ink on the light wash', () => {
    const INK = '#1a1a1a'; // --ink, the title colour in OnshapeNode.vue
    it('mixes 14% of the saturated colour over white', () => {
        expect(tintColor('#000000')).toBe('#DBDBDB');
        expect(categoryTint('Math')).toBe(tintColor(NODE_CATEGORY_COLORS.Math));
        expect(NODE_CATEGORY_TINTS.Math).toBe(categoryTint('Math'));
    });
    it('every mapped + neutral tint keeps dark ink >= 4.5:1', () => {
        const tints = [...Object.values(NODE_CATEGORY_TINTS), tintColor(NODE_CATEGORY_NEUTRAL)];
        for (const tint of tints) {
            expect(contrast(INK, tint), `${tint} vs ink`).toBeGreaterThanOrEqual(4.5);
            expect(luminance(tint)).toBeGreaterThan(luminance('#ffffff') - 0.35);
        }
    });
    it('tints are lighter than, and different from, their saturated colours', () => {
        for (const [category, colour] of Object.entries(NODE_CATEGORY_COLORS)) {
            expect(NODE_CATEGORY_TINTS[category]).not.toBe(colour);
            expect(luminance(NODE_CATEGORY_TINTS[category])).toBeGreaterThan(luminance(colour));
        }
    });
});

describe('nodeCategoryStylesheet: one generic rule, one declaration per category', () => {
    it('matches any element carrying the attribute and sets the title tint (#99)', () => {
        const css = nodeCategoryStylesheet();
        expect(css).toContain('[data-node-category] {');
        expect(css).toContain('--node-category-color');
        expect(css).toContain(`${NODE_CATEGORY_TINT_VAR}: ${tintColor(NODE_CATEGORY_NEUTRAL)};`);
        // The old 4px left-border accent is gone — the tint replaces it.
        expect(css).not.toContain('border-left');
        for (const [category, colour] of Object.entries(NODE_CATEGORY_COLORS)) {
            expect(css).toContain(`[data-node-category="${category}"] { --node-category-color: ${colour}; ${NODE_CATEGORY_TINT_VAR}: ${NODE_CATEGORY_TINTS[category]}; }`);
        }
    });

    it('installs once and updates in place (idempotent)', () => {
        const head: any[] = [];
        const doc: any = {
            getElementById: (id: string) => head.find((el) => el.id === id) ?? null,
            createElement: () => ({ id: '', textContent: '' }),
            head: { appendChild: (el: any) => { head.push(el); } },
        };
        installNodeCategoryStyles(doc);
        installNodeCategoryStyles(doc);
        expect(head).toHaveLength(1);
        expect(head[0].id).toBe(NODE_CATEGORY_STYLE_ID);
        expect(head[0].textContent).toBe(nodeCategoryStylesheet());
    });
});
