/**
 * #7 — Spec library service: shared types.
 *
 * The catalog is built over the scraped FsDoc library
 * (`featurescript-library.json`) plus a curated classification allowlist
 * (`classification.json`). Nothing here is wired into the UI (that is #8):
 * this module only answers "what exists, what kind is it, and what are its
 * typed ports".
 */

/** Classification kinds. `not-node-able` is the default for anything unclassified. */
export type CatalogKind =
    | 'statement' // FeatureScript statement form: takes a Context.
    | 'value' // Pure expression form: no Context, returns a value.
    | 'type' // A FeatureScript type declaration, not callable.
    | 'enum' // An enum declaration, not callable.
    | 'const' // A const declaration, not callable.
    | 'not-node-able'; // Unclassified or unusable as a node.

/**
 * The value-type model a port is typed against. The UI-facing discriminators
 * (`Boolean`, `String`, `Enum`, `Id`, `Context`, `ValueWithUnits`,
 * `QueryList`, `Selection`) are the `OnshapeType` discriminators in
 * `onshape-utils/featurescripttypes.ts`; the rest are FeatureScript value
 * types a pure function can pass around (`Vector`, `Plane`, ...). `Unknown`
 * means the scraped type could not be curated into a node-able port.
 */
export type CatalogValueType =
    | 'Boolean'
    | 'String'
    | 'Enum'
    | 'Id'
    | 'Context'
    | 'ValueWithUnits'
    | 'QueryList'
    | 'Selection'
    | 'number'
    | 'Vector'
    | 'Plane'
    | 'Sketch'
    | 'CoordSystem'
    | 'Line'
    | 'Matrix'
    | 'Transform'
    | 'MassProperties'
    | 'Box3d'
    | 'EdgeConvexityType'
    | 'DistanceResult'
    | 'EdgeCurvatureResult'
    | 'FaceCurvatureResult'
    | 'BSplineCurve'
    | 'MatrixWithUnits'
    | 'Query'
    /** `array` of an element the catalog does not further type (e.g. `array<Transform>`). */
    | 'array'
    | 'map'
    | 'Unknown';

export interface CatalogPort {
    name: string;
    /** Curated value type (see `typemap.ts`). */
    valueType: CatalogValueType;
    /** The scraper's raw parameter type, kept for auditing. */
    scrapedType: string;
    /** Enum name when `valueType` is `Enum`. */
    enumName?: string;
    description: string;
    /**
     * Curated FeatureScript literal emitted for this input when it is not
     * connected (issue #11 utility nodes). `undefined` means the input has no
     * default, so codegen falls back to the port name.
     */
    defaultLiteral?: string;
}

export interface CatalogEntry {
    /** Stable key: `${name}::${descriptor}` (the dedupe key). */
    key: string;
    name: string;
    category: string;
    file: string;
    descriptor: string;
    signature: string;
    description: string;
    kind: CatalogKind;
    /** True only for statement/value entries whose ports are all typed,
     * or for statement entries node-able via the generic-definition path. */
    nodeable: boolean;
    /**
     * True for standard-library `statement` entries whose
     * `(context, id, definition is map)` signature carries an untyped
     * generic definition map. Such entries are node-able: the factory
     * synthesizes a `CustomFeatureNode` from the known definition
     * parameters (if any) and emits an explicit generic definition map
     * for the rest. The definition schema is NOT known — the node must
     * not pretend otherwise (see the generic-definition warning in the
     * node chrome and palette meta).
     */
    genericDefinition?: boolean;
    /** Curated utility identity (issue #11), e.g. `vector`, `opTransform`. */
    utilityId?: string;
    /**
     * Deliberate grey-out (Wave 4): when set, the entry is NOT nodeable
     * but IS shown in the palette disabled, with this reason as its
     * tooltip — the Blender-parity features probed and deferred (no std
     * quaternion type, no resample ops, ...). Merely-untyped scraped
     * entries have no blockedReason and stay hidden.
     */
    blockedReason?: string;
    inputs: CatalogPort[];
    outputs: CatalogPort[];
}

/** One Feature Studio element, as `getFeatureStudioSpecs` addresses it. */
export interface ElementTarget {
    did: string;
    wvm: string;
    wvmid: string;
    eid: string;
}

/** Fetches the live feature specs for one element. Injected so tests never hit the network. */
export type SpecFetcher = (target: ElementTarget) => Promise<unknown[]>;
