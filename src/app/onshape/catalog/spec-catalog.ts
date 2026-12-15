/**
 * #7 — Loader/index over `featurescript-library.json`.
 *
 * Entries are deduplicated by name+descriptor (first occurrence wins —
 * overloads that share name and descriptor, e.g. the two `box3d` forms, are
 * collapsed to one entry; see the report for #7) and keyed by name and
 * category. Every entry gets a kind from the classification allowlist
 * (`classification.json`); anything absent from the allowlist defaults to
 * `not-node-able` rather than producing a broken node.
 *
 * `nodeable` is stricter than the kind: only `statement`/`value` entries
 * whose input and output ports all map to a known value type (see
 * `typemap.ts`) are node-able.
 */
import libraryJson from '../featurescript-library.json';
import classificationJson from './classification.json';
import { mapScrapedType } from './typemap';
import { UTILITY_OVERRIDES, autoInputEntry, bnBlockedEntries, bnBoundBoxEntries, bnGeometryEntries, bnScalarEntries, bnSketchEntries, bnVectorEntries, evToleranceEntries, instanceOnPointsEntry } from './utility-overrides';
import type { CatalogEntry, CatalogKind, CatalogPort } from './types';

interface RawParameter {
    name?: string;
    type?: string;
    description?: string;
}

interface RawEntry {
    name: string;
    descriptor?: string;
    signature?: string;
    returnType?: string;
    description?: string;
    parameters?: RawParameter[];
}

interface RawFile {
    fileName?: string;
    entries?: RawEntry[];
}

interface RawCategory {
    name: string;
    files?: RawFile[];
}

interface RawLibrary {
    categories?: RawCategory[];
}

interface RawClassification {
    entries?: Record<string, CatalogKind>;
}

export interface SpecCatalog {
    readonly entries: readonly CatalogEntry[];
    readonly categories: readonly string[];
    list(category: string): CatalogEntry[];
    search(term: string): CatalogEntry[];
    get(key: string): CatalogEntry | undefined;
}

export function entryKey(name: string, descriptor: string): string {
    return `${name}::${descriptor}`;
}

/**
 * Skip scraper artifacts that are not parameters: enum entries carry a
 * `Value` member typed `Description`, and a few entries carry prose where a
 * type belongs. Those are not ports.
 */
function isScraperArtifact(param: RawParameter): boolean {
    return param.type === 'Description';
}

export function buildCatalog(library: RawLibrary, classification: RawClassification): SpecCatalog {
    const kinds = classification.entries ?? {};
    const entries: CatalogEntry[] = [];
    const seen = new Set<string>();
    const enumNames = new Set<string>();
    const typeNames = new Set<string>();
    const categorySet = new Set<string>();

    // First pass: gather the enum/type names the typemap needs.
    for (const category of library.categories ?? []) {
        for (const file of category.files ?? []) {
            for (const raw of file.entries ?? []) {
                if (raw.descriptor === 'enum') enumNames.add(raw.name);
                if (raw.descriptor === 'type') typeNames.add(raw.name);
            }
        }
    }

    for (const category of library.categories ?? []) {
        categorySet.add(category.name);
        for (const file of category.files ?? []) {
            for (const raw of file.entries ?? []) {
                const descriptor = raw.descriptor ?? '';
                const key = entryKey(raw.name, descriptor);
                if (seen.has(key)) continue;
                seen.add(key);

                const kind: CatalogKind = kinds[key] ?? 'not-node-able';
                const nameSets = { enumNames, typeNames };
                const inputs: CatalogPort[] = (raw.parameters ?? [])
                    .filter((p) => !isScraperArtifact(p))
                    .map((p) => {
                        const scrapedType = p.type ?? '';
                        const mapped = mapScrapedType(scrapedType, nameSets);
                        return {
                            name: p.name ?? '',
                            valueType: mapped.valueType,
                            scrapedType,
                            enumName: mapped.enumName,
                            description: p.description ?? '',
                        };
                    });
                const returnType = raw.returnType ?? '';
                const outputs: CatalogPort[] =
                    returnType === ''
                        ? []
                        : [
                              {
                                  name: 'return',
                                  valueType: mapScrapedType(returnType, nameSets).valueType,
                                  scrapedType: returnType,
                                  description: '',
                              },
                          ];

                const typed =
                    inputs.every((p) => p.valueType !== 'Unknown') &&
                    outputs.every((p) => p.valueType !== 'Unknown');
                // Standard-library statement path: `(context, id, definition
                // is map)` statements carry the definition as an untyped
                // generic map, which made `typed` false and hid the entry
                // (e.g. `chamfer`, `fillet`) from every search/palette that
                // builds from nodeable entries. Such an entry is still
                // node-able when every *other* port is typed: the factory
                // synthesizes a CustomFeatureNode from those ports and the
                // definition map is emitted explicitly as generic. Entries
                // with untyped definition children stay not-node-able.
                const TRIO = new Set(['context', 'id', 'definition']);
                const hasStdlibSignature =
                    inputs.some((p) => p.name === 'context' && p.valueType === 'Context') &&
                    inputs.some((p) => p.name === 'id' && p.valueType === 'Id') &&
                    inputs.some((p) => p.name === 'definition' && p.scrapedType === 'map');
                const genericDefinition =
                    kind === 'statement' &&
                    hasStdlibSignature &&
                    inputs
                        .filter((p) => !TRIO.has(p.name))
                        .every((p) => p.valueType !== 'Unknown') &&
                    outputs.every((p) => p.valueType !== 'Unknown');
                const nodeable = (kind === 'statement' || kind === 'value') && (typed || genericDefinition);

                entries.push({
                    key,
                    name: raw.name,
                    category: category.name,
                    file: file.fileName ?? '',
                    descriptor,
                    signature: raw.signature ?? '',
                    description: raw.description ?? '',
                    kind,
                    nodeable,
                    ...(genericDefinition ? { genericDefinition: true as const } : {}),
                    inputs,
                    outputs,
                });
            }
        }
    }

    // #11: curated utility ports replace the scraped ports for the
    // vector/matrix/transform family — the scrape collapsed overloads and
    // left scraper junk as types, which made them not node-able. Overrides
    // apply only to the real shipped library (identified by the presence of
    // the `opPattern` entry), never to small hand-built fixtures.
    // The instance-on-points node has no scraped entry (FeatureScript has
    // no geometry-nodes instancing), so it is registered synthetically for
    // the real library only.
    const isRealLibrary = seen.has('opPattern::');
    if (isRealLibrary) {
        // Pattern features (2026-12-13, usability plan #13): linearPattern /
        // circularPattern / curvePattern / mirror scrape (derivedMirror has no library entry)
        // with an untyped `instanceFunction` port (a function-typed pattern
        // parameter the scrape cannot type), which fails the `typed` gate
        // and hid them from the palette entirely. The factory resolves
        // their real specs from the cache (statement path), so placement
        // is safe; unwired `instanceFunction` is omitted from the emitted
        // definition map (proven by qa/fixtures/pattern-graph.json).
        const PATTERN_FEATURES = new Set(['linearPattern', 'circularPattern', 'curvePattern', 'mirror']);
        for (const entry of entries) {
            if (PATTERN_FEATURES.has(entry.name)) {
                entry.nodeable = true;
            }
        }
        for (const entry of entries) {
            const override = UTILITY_OVERRIDES[entry.key];
            if (override != null) {
                entry.inputs = override.inputs.map((p) => ({ ...p }));
                entry.outputs = override.outputs.map((p) => ({ ...p }));
                entry.kind = override.kind;
                entry.nodeable = true;
                entry.utilityId = override.utilityId;
            }
        }
        // Wave 0 (nodelib P0-2): `op*` twins (opExtrude) duplicate the bare
        // feature entry (extrude) but resolve no cached spec, so the factory
        // synthesizes a truncated definition map and emission silently drops
        // params. Hide the twin from the palette when the bare entry exists;
        // genuinely op-only entries (no bare twin) stay. Saved graphs with
        // op* nodes still load/emission unchanged — only placement is gated.
        {
            const names = new Set(entries.map((e) => e.name));
            for (const entry of entries) {
                const bare = /^op([A-Z].*)$/.exec(entry.name)?.[1];
                if (bare != null && names.has(bare[0].toLowerCase() + bare.slice(1))) {
                    entry.nodeable = false;
                }
            }
        }
        const synthetic = instanceOnPointsEntry();
        entries.push(synthetic);
        categorySet.add(synthetic.category);
        for (const ev of evToleranceEntries()) {
            entries.push(ev);
            categorySet.add(ev.category);
        }
        const autoInput = autoInputEntry();
        entries.push(autoInput);
        categorySet.add(autoInput.category);
        for (const bn of bnScalarEntries()) {
            entries.push(bn);
            categorySet.add(bn.category);
        }
        for (const bn of bnVectorEntries()) {
            entries.push(bn);
            categorySet.add(bn.category);
        }
        for (const bn of bnGeometryEntries()) {
            entries.push(bn);
            categorySet.add(bn.category);
        }
        for (const bn of bnSketchEntries()) {
            entries.push(bn);
            categorySet.add(bn.category);
        }
        for (const bn of bnBlockedEntries()) {
            entries.push(bn);
            categorySet.add(bn.category);
        }
        for (const bn of bnBoundBoxEntries()) {
            entries.push(bn);
            categorySet.add(bn.category);
        }
        // Wave 1 (nodelib P0-1): cached BTFeatureSpec-129 specs with no
        // scraped library entry are unreachable from the palette. The
        // factory resolves the real spec by featureType (verified live
        // 2026-12-15: every name below resolves in the std environment),
        // so synthetic statement entries suffice. Tolerance/table/computed
        // specs (angleTolerance, computeMass, cutlistTable,
        // routingCurveTable, ...) are NOT statement features and stay out.
        const SPEC_SYNTHETICS: ReadonlyArray<readonly [string, string]> = [
            ['cPoint', 'Onshape features'],
            ['derivedMirror', 'Onshape features'],
            ['nameEntity', 'Onshape features'],
            ['pcbEnd', 'PCB'],
            ['pcbStart', 'PCB'],
            ['sheetMetalCornerBreakAttributeBased', 'Sheet Metal'],
            ['sheetMetalHem', 'Sheet Metal'],
            ['sheetMetalJog', 'Sheet Metal'],
            ['sheetMetalRecognize', 'Sheet Metal'],
            ['sheetMetalRefold', 'Sheet Metal'],
            ['sheetMetalRip', 'Sheet Metal'],
            ['sheetMetalUnfold', 'Sheet Metal'],
            ['variableStudioAssignVariable', 'Onshape features'],
        ];
        const trioPort = (name: string, valueType: CatalogPort['valueType'], description: string, scrapedType = ''): CatalogPort => ({
            name,
            valueType,
            scrapedType,
            description,
        });
        for (const [synName, synCategory] of SPEC_SYNTHETICS) {
            if (entries.some((e) => e.name === synName)) continue;
            entries.push({
                key: `${synName}::`,
                name: synName,
                category: synCategory,
                file: synName,
                descriptor: '',
                signature: `${synName}(context, id, definition)`,
                description: `Cached std feature spec ${synName} (synthetic palette entry, Wave 1).`,
                kind: 'statement',
                nodeable: true,
                genericDefinition: true,
                inputs: [
                    trioPort('context', 'Context', 'Feature context.'),
                    trioPort('id', 'Id', 'Feature id.'),
                    trioPort('definition', 'Unknown', 'Definition map (resolved from the cached spec).', 'map'),
                ],
                outputs: [trioPort('context', 'Context', 'Feature context.')],
            });
            categorySet.add(synCategory);
        }
        // Wave 1: scraped entries whose definition children failed the
        // typed gate get the same cache-resolution treatment as patterns.
        // newSketch/mateConnector stay out: they RETURN values (Sketch /
        // Query) a statement node cannot carry — bnNewSketchOnPlane and
        // the query helpers cover those shapes.
        const FORCED_NODEABLE = new Set(['assignVariable', 'constrainedSurface', 'queryVariable']);
        for (const entry of entries) {
            if (FORCED_NODEABLE.has(entry.name)) {
                entry.nodeable = true;
            }
        }
        // Wave 1 (nodelib P1-6): loft between in-feature sketches cannot
        // commit in Onshape (profile-query persistence wall, Dec-14
        // verdict). Grey it out with the reason instead of presenting it
        // as fully live; saved graphs using loft nodes still load.
        for (const entry of entries) {
            if (entry.name === 'loft') {
                entry.blockedReason =
                    'Parked: loft between in-feature sketches fails at Onshape commit (profile queries cannot serialize). See docs/large-review-plan-2026-12-15.md';
            }
        }
    }

    const byCategory = new Map<string, CatalogEntry[]>();
    for (const entry of entries) {
        const list = byCategory.get(entry.category) ?? [];
        list.push(entry);
        byCategory.set(entry.category, list);
    }
    const byKey = new Map(entries.map((e) => [e.key, e]));

    return {
        entries,
        categories: [...categorySet],
        list: (category: string) => [...(byCategory.get(category) ?? [])],
        search: (term: string) => {
            const needle = term.trim().toLowerCase();
            if (needle === '') return [];
            return entries
                .filter(
                    (e) =>
                        e.name.toLowerCase().includes(needle) ||
                        e.description.toLowerCase().includes(needle),
                )
                .sort(
                    (a, b) =>
                        Number(b.nodeable) - Number(a.nodeable) || a.name.localeCompare(b.name),
                );
        },
        get: (key: string) => byKey.get(key),
    };
}

/** The catalog over the shipped library and classification. */
export const defaultCatalog: SpecCatalog = buildCatalog(
    libraryJson as RawLibrary,
    classificationJson as RawClassification,
);
