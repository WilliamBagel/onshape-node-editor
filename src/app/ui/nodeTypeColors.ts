/**
 * Node type colour coding — the single source of truth for "what colour is a
 * Modeling node" on the canvas AND in the add-node palette.
 *
 * The palette items already carry a `category` (see `PaletteInsertable`), but
 * canvas node instances do not: a `FunctionNode` only knows its
 * `functionName`/`utilityId`, a `CustomFeatureNode` only its
 * `featureSpec.featureType`. The category is therefore DERIVED here at render
 * time — nothing is added to the serialized graph schema (graphs saved before
 * this change colour themselves identically on load).
 *
 * Design (#99, owner direction): the category colour is used as an ACCENT
 * only, in two places — a small dot beside the palette row's type label
 * (saturated colour, unchanged), and a light WASH of the colour behind the
 * node's title bar on the canvas. Title text stays dark ink on that light
 * tint, so the >= 4.5:1 rule holds by construction (asserted against the
 * tints by the unit test) and the saturated dark hue leaves the chrome —
 * which also answers the "palette reads dark" complaint. Every saturated
 * colour is nevertheless dark enough that white text WOULD be legible on
 * it (>= 4.5:1, enforced by the unit test), which is what the palette dots
 * and any future chip rely on.
 *
 * The accent is carried by the `data-node-category` attribute plus CSS
 * custom properties, so a node view that does not import this module still
 * gets its colour: the emitted stylesheet keys the properties off the
 * attribute. The attribute must sit on (or above) the visible card — e.g.
 * OnshapeNode's `.ns-dialog-frame`, whose header child consumes
 * `--node-category-tint` — not on an outer wrapper/root whose height can
 * exceed the card's (#95, when the accent was a border-left strip). Views
 * whose root is the card (math, frame) are already correct.
 */

import { defaultCatalog } from '../onshape/catalog/spec-catalog';
import type { PaletteInsertable } from '../rete/catalog-node-factory';

/** The attribute any node root can carry to opt into the accent. */
export const NODE_CATEGORY_ATTRIBUTE = 'data-node-category';

/** The custom property the generic accent rule paints from. */
export const NODE_CATEGORY_VAR = '--node-category-color';

/** The custom property the title-bar tint is painted from (light wash). */
export const NODE_CATEGORY_TINT_VAR = '--node-category-tint';

/** Fraction of the saturated category colour in a title-bar tint (rest white). */
export const NODE_CATEGORY_TINT_MIX = 0.10;

/**
 * Category colours. Every key is a category the catalog/palette actually
 * produces (`buildPaletteInsertables`), plus the canvas-only `Frame`.
 * Deliberately dark, saturated hues (Tailwind-700-ish) so a white label on a
 * chip of the same colour stays >= 4.5:1.
 */
export const NODE_CATEGORY_COLORS: Readonly<Record<string, string>> = {
    Modeling: '#B45309',
    Math: '#1D4ED8',
    Utilities: '#0F766E',
    Utility: '#15803D',
    'Onshape features': '#6D28D9',
    // #99: the feature being AUTHORED (define-feature/output-feature) is not
    // a library feature — vivid pink, distinct from the purple above.
    // #BE185D is 6.04:1 against white (unit-test sweep). Title-bar text is
    // dark ink on the light tint of this colour regardless.
    Definition: '#BE185D',
    Array: '#9F1239',
    'Group instance': '#475569',
    Frame: '#0369A1',
    enums: '#4B5563',
    // Grey stand-in node (drag onto it to create a feature parameter).
    'Auto Input': '#64748B',
    // Blender-parity bn* vector helpers category.
    Vector: '#9A3412',
    Sketch: '#A21CAF',
    // Wave 1 (2026-12-15): cached-spec synthetics (sheetMetal*, pcb*).
    'Sheet Metal': '#7C2D12',
    PCB: '#065F46',
};

/** Neutral used when an element carries the attribute but no known category. */
export const NODE_CATEGORY_NEUTRAL = '#52525B';

/** Canvas node has no resolvable category (unknown node type / function name). */
export const UNKNOWN_CATEGORY = 'Node';

/** 32-bit FNV-1a — small, dependency-free, stable across runs and engines. */
export function hashString(value: string): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < value.length; i += 1) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
}

function channelToHex(value: number): string {
    return Math.min(255, Math.max(0, Math.round(value * 255)))
        .toString(16)
        .padStart(2, '0');
}

/** HSL (h in degrees, s/l in 0..1) → `#rrggbb`. */
function hslToHex(h: number, s: number, l: number): string {
    const hue = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c / 2;
    const [r, g, b] =
        hue < 60 ? [c, x, 0]
        : hue < 120 ? [x, c, 0]
        : hue < 180 ? [0, c, x]
        : hue < 240 ? [0, x, c]
        : hue < 300 ? [x, 0, c]
        : [c, 0, x];
    return `#${channelToHex(r + m)}${channelToHex(g + m)}${channelToHex(b + m)}`;
}

/**
 * Deterministic colour for a category that is not in the map: the same name
 * always produces the same colour (hash → hue), and the fixed 60% / 28%
 * saturation/lightness keeps every hue >= 4.5:1 against white (worst measured
 * case 4.53:1 at orange-yellow; see the unit test's sweep).
 */
export function fallbackColorFor(name: string): string {
    return hslToHex(hashString(name || UNKNOWN_CATEGORY), 0.6, 0.28);
}

/** Colour for a category: mapped when known, deterministic hash colour otherwise. */
export function categoryColor(category: string): string {
    const mapped = NODE_CATEGORY_COLORS[category];
    return mapped ?? fallbackColorFor(category);
}

/** True when the category is one the map names explicitly (not the fallback). */
export function isMappedCategory(category: string): boolean {
    return Object.prototype.hasOwnProperty.call(NODE_CATEGORY_COLORS, category);
}

// ---------------------------------------------------------------------------
// Palette side
// ---------------------------------------------------------------------------

type PaletteItemLike = Partial<Pick<PaletteInsertable, 'category'>> | null | undefined;

/** The colour a palette row shows for its node type (the item's category). */
export function paletteItemCategory(item: PaletteItemLike): string {
    const category = item?.category?.trim();
    return category != null && category !== '' ? category : UNKNOWN_CATEGORY;
}

export function paletteItemColor(item: PaletteItemLike): string {
    return categoryColor(paletteItemCategory(item));
}

// ---------------------------------------------------------------------------
// Canvas side: derive a category from the node instance
// ---------------------------------------------------------------------------

interface NodeLike {
    type?: string;
    utilityId?: string;
    functionName?: string;
    featureSpec?: { featureType?: string; featureTypeName?: string };
}

/**
 * Node types that are not catalog entries, keyed by `OnshapeNode.type`.
 * Group Start/End share the group-instance colour — they are one family.
 */
const NODE_TYPE_CATEGORY: Readonly<Record<string, string>> = {
    'array-literal': 'Array',
    'array-concat': 'Array',
    'array-index': 'Array',
    'array-size': 'Array',
    'map-array': 'Array',
    'for-each': 'Array',
    'bounded-for': 'Array',
    'math-expression': 'Math',
    'group-instance': 'Group instance',
    'auto-input': 'Auto Input',
    'group-input': 'Group instance',
    'group-output': 'Group instance',
    'utility-statement': 'Utility',
    // #99: authored-vs-consumed is the key canvas distinction. define-feature
    // starts the feature the user is writing; output-feature ("End Feature")
    // terminates that same authored feature, so both belong to Definition —
    // a library CustomFeatureNode the user merely calls stays
    // 'Onshape features' (purple, via the catalog).
    'define-feature': 'Definition',
    'output-feature': 'Definition',
    frame: 'Frame',
};

/**
 * Name → catalog category, built once from the shipped catalog. Only node-able
 * entries count (a `type`/`enum` declaration sharing a name must not decide a
 * node's colour) and the first node-able entry wins, matching the palette that
 * offers the same first entry.
 */
let catalogCategoryIndex: Map<string, string> | null = null;

function catalogCategoryForName(name: string | undefined): string | undefined {
    if (name == null || name === '') return undefined;
    if (catalogCategoryIndex == null) {
        catalogCategoryIndex = new Map<string, string>();
        for (const entry of defaultCatalog.entries) {
            if (!entry.nodeable) continue;
            if (entry.kind !== 'statement' && entry.kind !== 'value') continue;
            if (!catalogCategoryIndex.has(entry.name)) catalogCategoryIndex.set(entry.name, entry.category);
        }
    }
    return catalogCategoryIndex.get(name);
}

/**
 * Category of a canvas node instance, derived from what the node stores.
 * Returns `UNKNOWN_CATEGORY` for anything unrecognised (still deterministic —
 * the fallback colour covers it).
 */
export function nodeCategory(node: unknown): string {
    const data = node as NodeLike | null | undefined;
    if (data == null) return UNKNOWN_CATEGORY;

    const type = data.type ?? '';
    if (type === 'function') {
        // Curated utility nodes are created from `utility-overrides`, not from a
        // catalog entry, so their palette category is "Utility" by construction.
        if (data.utilityId != null && data.utilityId !== '') return 'Utility';
        return catalogCategoryForName(data.functionName) ?? 'Math';
    }
    if (type === 'CustomFeature') {
        // `featureSpec` is private on CustomFeatureNode; read it off the
        // instance rather than widen that class (a parallel change owns it).
        const spec = data.featureSpec;
        return catalogCategoryForName(spec?.featureType) ?? catalogCategoryForName(spec?.featureTypeName) ?? 'Onshape features';
    }
    const known = NODE_TYPE_CATEGORY[type];
    if (known != null) return known;
    return catalogCategoryForName(type) ?? UNKNOWN_CATEGORY;
}

/** `#rrggbb` -> light tint: `NODE_CATEGORY_TINT_MIX` of it over white. */
export function tintColor(hex: string): string {
    const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
    if (match == null) return NODE_CATEGORY_NEUTRAL;
    const mix = NODE_CATEGORY_TINT_MIX;
    const channel = (start: number) => {
        const value = Math.round(parseInt(match[1].slice(start, start + 2), 16) * mix + 255 * (1 - mix));
        return Math.min(255, Math.max(0, value)).toString(16).padStart(2, '0');
    };
    return `#${channel(0)}${channel(2)}${channel(4)}`.toUpperCase();
}

/** Light title-bar tint for a category (derived from its saturated colour). */
export function categoryTint(category: string): string {
    return tintColor(categoryColor(category));
}

/** Title-bar tint per mapped category — the stylesheet's per-category values. */
export const NODE_CATEGORY_TINTS: Readonly<Record<string, string>> = Object.fromEntries(
    Object.entries(NODE_CATEGORY_COLORS).map(([category, colour]) => [category, tintColor(colour)]),
);

/** Accent colour painted on a canvas node instance. */
export function nodeColor(node: unknown): string {
    return categoryColor(nodeCategory(node));
}

// ---------------------------------------------------------------------------
// Stylesheet: the generic accent rule + one declaration per mapped category
// ---------------------------------------------------------------------------

export const NODE_CATEGORY_STYLE_ID = 'ns-node-category-accents';

/**
 * The emitted CSS. The first rule is deliberately generic — it matches ANY
 * element carrying `data-node-category` (including node views that never
 * import this module, e.g. the math expression node) — and sets the neutral
 * colour + tint defaults. The per-category rules below override both custom
 * properties; node views paint their TITLE BAR with
 * `background: var(--node-category-tint, transparent)` (dark title text on
 * the light wash). Tints are precomputed from the saturated hexes
 * (`tintColor`) rather than `color-mix()` so the exact painted colour is
 * unit-testable and identical in every engine.
 */
export function nodeCategoryStylesheet(): string {
    const declarations = Object.entries(NODE_CATEGORY_COLORS)
        .map(([category, color]) => `[${NODE_CATEGORY_ATTRIBUTE}="${category}"] { ${NODE_CATEGORY_VAR}: ${color}; ${NODE_CATEGORY_TINT_VAR}: ${NODE_CATEGORY_TINTS[category]}; }`)
        .join('\n');
    return [
        `[${NODE_CATEGORY_ATTRIBUTE}] {`,
        `  ${NODE_CATEGORY_VAR}: ${NODE_CATEGORY_NEUTRAL};`,
        `  ${NODE_CATEGORY_TINT_VAR}: ${tintColor(NODE_CATEGORY_NEUTRAL)};`,
        `}`,
        declarations,
    ].join('\n');
}

/**
 * Install (idempotently) the accent stylesheet into a document. Called from the
 * shared node chrome so any node view — including ones that do not import this
 * module — picks up its category colour from its attribute alone.
 */
export function installNodeCategoryStyles(doc?: Document): void {
    const target = doc ?? (typeof document === 'undefined' ? undefined : document);
    if (target == null) return;
    const existing = target.getElementById(NODE_CATEGORY_STYLE_ID);
    const css = nodeCategoryStylesheet();
    if (existing != null) {
        if (existing.textContent !== css) existing.textContent = css;
        return;
    }
    const style = target.createElement('style');
    style.id = NODE_CATEGORY_STYLE_ID;
    style.textContent = css;
    target.head.appendChild(style);
}
