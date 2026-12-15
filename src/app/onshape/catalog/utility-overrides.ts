/**
 * Curated utility-node ports (#11) over the scraped library.
 *
 * The scrape is not a typing source: overloads that share name+descriptor
 * collapse to the first occurrence (see spec-catalog.ts), and parameter
 * types are frequently scraper junk (`x`, `Description`, generic `array`).
 * That leaves the vector/matrix/transform family not node-able. The
 * `UTILITY_OVERRIDES` below replace the ports of the scraped entries with
 * the signatures verified against `featurescript-library.json`, keeping the
 * scraped category/file/description for auditing. `INSTANCE_ON_POINTS` has
 * no scraped entry — FeatureScript has no geometry-nodes instancing
 * concept — so it is registered as a synthetic catalog entry by
 * spec-catalog.ts.
 *
 * Signatures verified against the scraped library:
 * - vector(x,y,z) -> Vector; cross(vector1, vector2) -> Vector;
 *   normalize(vector) -> Vector; perpendicularVector(vec) -> Vector
 * - matrix(value array) -> Matrix; identityMatrix(size number) -> Matrix;
 *   diagonalMatrix(diagonalValues array) -> Matrix;
 *   rotationMatrix3d(axis Vector, angle ValueWithUnits) -> Matrix
 *   (the from/to overload is not this node's form)
 * - transform(linear Matrix, translation Vector) -> Transform
 * - opTransform(context, id, { bodies, transform })
 * - opPattern(context, id, { entities, transforms, instanceNames })
 */
import type { CatalogEntry, CatalogKind, CatalogPort } from './types';

export interface BnHelper {
    name: string;
    source: string;
    dependsOn?: string[];
}

export interface UtilityOverride {
    utilityId: string;
    /** Display title (overloads make the bare FS name ambiguous). */
    displayName: string;
    kind: CatalogKind;
    inputs: CatalogPort[];
    outputs: CatalogPort[];
    /** Expression template for value nodes; omitted means `fsName(args)`. */
    template?: string;
    /** Inline helper definition emitted into the generated studio (bn*). */
    helper?: BnHelper;
    /** One-line tooltip; always names the FeatureScript function mapped to. */
    tooltip: string;
}

const port = (
    name: string,
    valueType: CatalogPort['valueType'],
    description: string,
    defaultLiteral?: string,
    scrapedType?: string,
): CatalogPort => ({ name, valueType, scrapedType: scrapedType ?? valueType, description, defaultLiteral });


// ---------------------------------------------------------------------------
// Blender-parity scalar helpers (Wave 1, Phase 0 inline): pure-FS `bn*`
// functions emitted into the generated studio once per graph. All values
// are unitless `number` (Blender Math-node semantics; quantity overloads
// are a documented follow-up, see docs/blender-node-library-plan.md).
// ---------------------------------------------------------------------------

const bnFn = (
    name: string,
    params: string,
    body: string,
): string => `function ${name}(${params}) returns number
{
${body.split("\n").map((l) => "\t" + l).join("\n")}
}`;

const num = (name: string, description: string, defaultLiteral = "0"): CatalogPort =>
    port(name, "number", description, defaultLiteral);

/** Vector-returning sibling of bnFn (the scalar helper hardcodes number). */
const bnFnV = (
    name: string,
    params: string,
    returnType: string,
    body: string,
): string => `function ${name}(${params}) returns ${returnType}
{
${body.split("\n").map((l) => "\t" + l).join("\n")}
}`;

const vec = (name: string, description: string): CatalogPort =>
    port(name, "Vector", description, "vector(0, 0, 0)");

const bnVectorOut: CatalogPort[] = [port("return", "Vector", "Result vector.")];

const bnOut: CatalogPort[] = [port("return", "number", "Result.")];

interface BnScalarSpec {
    id: string;
    displayName: string;
    tooltip: string;
    inputs: CatalogPort[];
    template: string;
    source: string;
    dependsOn?: string[];
}

const BN_SCALARS: BnScalarSpec[] = [
    {
        id: "bnPow", displayName: "bnPow",
        tooltip: "Blender Math > Power. Generated helper bnPow (base must be > 0).",
        inputs: [num("base", "Base value.", "2"), num("exponent", "Exponent.", "2")],
        template: "bnPow({base}, {exponent})",
        source: bnFn("bnPow", "base is number, exponent is number", "return exp(exponent * log(base));"),
    },
    {
        id: "bnLerp", displayName: "bnLerp",
        tooltip: "Blender Mix (float) > Lerp. Generated helper bnLerp.",
        inputs: [num("a", "Start value."), num("b", "End value.", "1"), num("t", "Factor 0..1.", "0.5")],
        template: "bnLerp({a}, {b}, {t})",
        source: bnFn("bnLerp", "a is number, b is number, t is number", "return a + (b - a) * t;"),
    },
    {
        id: "bnFract", displayName: "bnFract",
        tooltip: "Blender Math > Fraction. Generated helper bnFract.",
        inputs: [num("x", "Value.")],
        template: "bnFract({x})",
        source: bnFn("bnFract", "x is number", "return x - floor(x);"),
    },
    {
        id: "bnSign", displayName: "bnSign",
        tooltip: "Blender Math > Sign. Generated helper bnSign.",
        inputs: [num("x", "Value.")],
        template: "bnSign({x})",
        source: bnFn("bnSign", "x is number", "return x < 0 ? -1 : (x > 0 ? 1 : 0);"),
    },
    {
        id: "bnModFloor", displayName: "bnModFloor",
        tooltip: "Blender Math > Modulo (floor). Generated helper bnModFloor.",
        inputs: [num("a", "Dividend.", "5"), num("b", "Divisor.", "2")],
        template: "bnModFloor({a}, {b})",
        source: bnFn("bnModFloor", "a is number, b is number", "return a - b * floor(a / b);"),
    },
    {
        id: "bnModTrunc", displayName: "bnModTrunc",
        tooltip: "Blender Math > Modulo (truncated, sign of dividend). Generated helper bnModTrunc.",
        inputs: [num("a", "Dividend.", "5"), num("b", "Divisor.", "2")],
        template: "bnModTrunc({a}, {b})",
        source: bnFn("bnModTrunc", "a is number, b is number",
            "var q = floor(abs(a) / abs(b));\nif (a * b < 0)\n{\n\tq = -q;\n}\nreturn a - b * q;"),
    },
    {
        id: "bnWrap", displayName: "bnWrap",
        tooltip: "Blender Math > Wrap (modulo into [min, max)). Generated helper bnWrap.",
        inputs: [num("x", "Value."), num("min", "Range minimum."), num("max", "Range maximum.", "1")],
        template: "bnWrap({x}, {min}, {max})",
        source: bnFn("bnWrap", "x is number, min is number, max is number",
            "var range = max - min;\nreturn min + (x - min) - range * floor((x - min) / range);"),
    },
    {
        id: "bnPingPong", displayName: "bnPingPong",
        tooltip: "Blender Math > Ping-Pong. Generated helper bnPingPong.",
        inputs: [num("x", "Value."), num("scale", "Scale.", "1")],
        template: "bnPingPong({x}, {scale})",
        source: bnFn("bnPingPong", "x is number, scale is number",
            "var t = bnFract(x * scale);\nreturn t < 0.5 ? t * 2 : 2 - t * 2;"),
        dependsOn: ["bnFract"],
    },
    {
        id: "bnSnap", displayName: "bnSnap",
        tooltip: "Blender Math > Snap (round to increment). Generated helper bnSnap.",
        inputs: [num("x", "Value."), num("increment", "Snap increment.", "1")],
        template: "bnSnap({x}, {increment})",
        source: bnFn("bnSnap", "x is number, increment is number",
            "return floor(x / increment + 0.5) * increment;"),
    },
    {
        id: "bnSmoothStep", displayName: "bnSmoothStep",
        tooltip: "Blender Math > Smoothstep (smoothstep interpolation). Generated helper bnSmoothStep.",
        inputs: [num("edge0", "Lower edge."), num("edge1", "Upper edge.", "1"), num("x", "Value.")],
        template: "bnSmoothStep({edge0}, {edge1}, {x})",
        source: bnFn("bnSmoothStep", "edge0 is number, edge1 is number, x is number",
            "var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);\nreturn t * t * (3 - 2 * t);"),
    },
    {
        id: "bnSmootherStep", displayName: "bnSmootherStep",
        tooltip: "Blender Math > Smootherstep. Generated helper bnSmootherStep.",
        inputs: [num("edge0", "Lower edge."), num("edge1", "Upper edge.", "1"), num("x", "Value.")],
        template: "bnSmootherStep({edge0}, {edge1}, {x})",
        source: bnFn("bnSmootherStep", "edge0 is number, edge1 is number, x is number",
            "var t = clamp((x - edge0) / (edge1 - edge0), 0, 1);\nreturn t * t * t * (t * (t * 6 - 15) + 10);"),
    },
    {
        id: "bnSmoothMin", displayName: "bnSmoothMin",
        tooltip: "Polynomial smooth-min (k = smoothing radius, > 0). Generated helper bnSmoothMin.",
        inputs: [num("a", "First value."), num("b", "Second value.", "1"), num("k", "Smoothing radius.", "0.5")],
        template: "bnSmoothMin({a}, {b}, {k})",
        source: bnFn("bnSmoothMin", "a is number, b is number, k is number",
            "var h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);\nreturn b * (1 - h) + a * h - k * h * (1 - h);"),
    },
    {
        id: "bnSmoothMax", displayName: "bnSmoothMax",
        tooltip: "Polynomial smooth-max (k = smoothing radius, > 0). Generated helper bnSmoothMax.",
        inputs: [num("a", "First value."), num("b", "Second value.", "1"), num("k", "Smoothing radius.", "0.5")],
        template: "bnSmoothMax({a}, {b}, {k})",
        source: bnFn("bnSmoothMax", "a is number, b is number, k is number",
            "return -bnSmoothMin(-a, -b, k);"),
        dependsOn: ["bnSmoothMin"],
    },
    {
        id: "bnMapRange", displayName: "bnMapRange",
        tooltip: "Blender Map Range (Linear/Stepped/Smoothstep/Smootherstep). Generated helper bnMapRange.",
        inputs: [
            num("x", "Input value."),
            num("fromMin", "Source minimum."),
            num("fromMax", "Source maximum.", "1"),
            num("toMin", "Target minimum."),
            num("toMax", "Target maximum.", "1"),
            port("interp", "String", "Interpolation mode.", '"Linear"'),
            num("steps", "Steps (Stepped mode).", "1"),
            port("clampIt", "Boolean", "Clamp input to source range.", "false"),
        ],
        template: "bnMapRange({x}, {fromMin}, {fromMax}, {toMin}, {toMax}, {interp}, {steps}, {clampIt})",
        source: bnFn("bnMapRange",
            "x is number, fromMin is number, fromMax is number, toMin is number, toMax is number, interp is string, steps is number, clampIt is boolean",
            "var t = (x - fromMin) / (fromMax - fromMin);\nif (clampIt)\n{\n\tt = clamp(t, 0, 1);\n}\nif (interp == \"Stepped\")\n{\n\tt = floor(t * steps) / steps;\n}\nelse if (interp == \"Smoothstep\")\n{\n\tt = clamp(t, 0, 1);\n\tt = t * t * (3 - 2 * t);\n}\nelse if (interp == \"Smootherstep\")\n{\n\tt = clamp(t, 0, 1);\n\tt = t * t * t * (t * (t * 6 - 15) + 10);\n}\nreturn toMin + (toMax - toMin) * t;"),
    },
    {
        id: "bnHashValue", displayName: "bnHashValue",
        tooltip: "Deterministic pseudo-random 0..1 from value+seed (not Blender-identical). Generated helper bnHashValue.",
        inputs: [num("value", "Hash input."), num("seed", "Seed.")],
        template: "bnHashValue({value}, {seed})",
        source: bnFn("bnHashValue", "value is number, seed is number",
            "return bnFract(sin(value * 127.1 + seed * 311.7) * 43758.5453);"),
        dependsOn: ["bnFract"],
    },
];

const BN_SCALAR_OVERRIDES: Record<string, UtilityOverride> = Object.fromEntries(
    BN_SCALARS.map((s) => [`${s.id}::bn`, {
        utilityId: s.id,
        displayName: s.displayName,
        kind: "value" as const,
        inputs: s.inputs,
        outputs: bnOut,
        template: s.template,
        tooltip: s.tooltip,
        helper: { name: s.id, source: s.source, ...(s.dependsOn != null ? { dependsOn: s.dependsOn } : {}) },
    } satisfies UtilityOverride]),
);

// ---------------------------------------------------------------------------
// Blender-parity vector helpers (Wave 1 vector set, 2026-12-13): pure-FS
// `bn*` Vector functions over std dot/cross/sqrt/sin/cos + vector
// arithmetic. Normals/axes are caller-normalized, matching Blender's
// contracts. bnTransformPoint/Direction added after fetching transform.fs:
// std applies transforms via the `Transform * Vector` operator (point =
// translation + linear*v); direction is linear-only via t.linear * v.
// ---------------------------------------------------------------------------

interface BnVectorSpec {
    id: string;
    tooltip: string;
    inputs: CatalogPort[];
    outputs: CatalogPort[];
    template: string;
    source?: string;
}

const BN_VECTORS: BnVectorSpec[] = [
    {
        id: "bnVectorLength",
        tooltip: "Blender Vector Math > Length. Generated helper bnVectorLength (sqrt of dot).",
        inputs: [vec("v", "Vector.")],
        outputs: bnOut,
        template: "bnVectorLength({v})",
        source: bnFnV("bnVectorLength", "v is Vector", "number", "return sqrt(dot(v, v));"),
    },
    {
        id: "bnLerpVector",
        tooltip: "Blender Mix (vector) > Lerp. Template over FS vector arithmetic (no helper).",
        inputs: [vec("a", "Start vector."), vec("b", "End vector."), num("t", "Factor 0..1.", "0.5")],
        outputs: bnVectorOut,
        template: "{a} + ({b} - {a}) * {t}",
    },
    {
        id: "bnVectorReflect",
        tooltip: "Blender Vector Math > Reflect. Generated helper bnVectorReflect (normal must be normalized).",
        inputs: [vec("v", "Incident vector."), vec("n", "Normal (normalized).")],
        outputs: bnVectorOut,
        template: "bnVectorReflect({v}, {n})",
        source: bnFnV("bnVectorReflect", "v is Vector, n is Vector", "Vector", "return v - n * (2 * dot(v, n));"),
    },
    {
        id: "bnFaceForward",
        tooltip: "Blender Vector Math > Faceforward. Generated helper bnFaceForward.",
        inputs: [vec("incident", "Incident vector."), vec("reference", "Reference vector.")],
        outputs: bnVectorOut,
        template: "bnFaceForward({incident}, {reference})",
        source: bnFnV("bnFaceForward", "incident is Vector, reference is Vector", "Vector",
            "return dot(incident, reference) < 0 ? -incident : incident;"),
    },
    {
        id: "bnVectorRefract",
        tooltip: "Blender Vector Math > Refract. Generated helper bnVectorRefract (normal normalized; total internal reflection yields the zero vector).",
        inputs: [vec("incident", "Incident vector."), vec("normal", "Normal (normalized)."), num("eta", "IOR ratio (entering/exiting).", "1")],
        outputs: bnVectorOut,
        template: "bnVectorRefract({incident}, {normal}, {eta})",
        source: bnFnV("bnVectorRefract", "incident is Vector, normal is Vector, eta is number", "Vector",
            "var d = dot(incident, normal);\nvar k = 1 - eta * eta * (1 - d * d);\nreturn k < 0 ? vector(0, 0, 0) : incident * eta + normal * (eta * d - sqrt(k));"),
    },
    {
        id: "bnTransformPoint",
        tooltip: "Blender Vector Math > Transform Point. Std Transform*Vector operator (translation + linear*point); template, no helper.",
        inputs: [vec("point", "Point vector."), port("transform", "Transform", "Transform to apply.", "identityTransform()")],
        outputs: bnVectorOut,
        template: "{transform} * {point}",
    },
    {
        id: "bnTransformDirection",
        tooltip: "Blender Vector Math > Transform Direction. Generated helper bnTransformDirection (linear part only, no translation).",
        inputs: [vec("direction", "Direction vector."), port("transform", "Transform", "Transform to apply.", "identityTransform()")],
        outputs: bnVectorOut,
        template: "bnTransformDirection({direction}, {transform})",
        source: bnFnV("bnTransformDirection", "direction is Vector, t is Transform", "Vector", "return t.linear * direction;"),
    },
    {
        id: "bnAxisAngleToTransform",
        tooltip: "Blender axis-angle rotation as a Transform. Template over std rotationMatrix3d(axis, angle) + transform(matrix, zero translation); angle is a quantity (default 90 degree).",
        inputs: [
            vec("axis", "Rotation axis (normalized)."),
            port("angle", "ValueWithUnits", "Rotation angle (quantity).", "90 * degree"),
        ],
        outputs: [port("return", "Transform", "Rotation transform (no translation).")],
        template: "transform(rotationMatrix3d({axis}, {angle}), vector(0 * millimeter, 0 * millimeter, 0 * millimeter))",
    },
    {
        id: "bnRotateVector",
        tooltip: "Blender Vector Math > Rotate (axis-angle). Generated helper bnRotateVector via Rodrigues' formula (axis normalized, angle in radians).",
        inputs: [vec("v", "Vector to rotate."), vec("axis", "Rotation axis (normalized)."), num("angle", "Angle in radians.")],
        outputs: bnVectorOut,
        template: "bnRotateVector({v}, {axis}, {angle})",
        source: bnFnV("bnRotateVector", "v is Vector, axis is Vector, angle is number", "Vector",
            "var c = cos(angle);\nvar s = sin(angle);\nreturn v * c + cross(axis, v) * s + axis * (dot(axis, v) * (1 - c));"),
    },
];

const BN_VECTOR_OVERRIDES: Record<string, UtilityOverride> = Object.fromEntries(
    BN_VECTORS.map((s) => [`${s.id}::bn`, {
        utilityId: s.id,
        displayName: s.id,
        kind: "value" as const,
        inputs: s.inputs,
        outputs: s.outputs,
        template: s.template,
        tooltip: s.tooltip,
        ...(s.source != null ? { helper: { name: s.id, source: s.source } } : {}),
    } satisfies UtilityOverride]),
);

/** Synthetic palette entries for the bn vector helpers (no scraped entries exist). */
export function bnVectorEntries(): CatalogEntry[] {
    return BN_VECTORS.map((s) => ({
        key: `${s.id}::bn`,
        name: s.id,
        category: "Vector",
        file: s.id,
        descriptor: "bn",
        signature: s.template,
        description: s.tooltip,
        kind: "value" as const,
        nodeable: true,
        utilityId: s.id,
        inputs: s.inputs,
        outputs: s.outputs,
    }));
}

/** Synthetic palette entries for the bn scalar helpers (no scraped entries exist). */
export function bnScalarEntries(): CatalogEntry[] {
    return BN_SCALARS.map((s) => ({
        key: `${s.id}::bn`,
        name: s.id,
        category: "Math",
        file: s.id,
        descriptor: "bn",
        signature: s.template,
        description: s.tooltip,
        kind: "value" as const,
        nodeable: true,
        utilityId: s.id,
        inputs: s.inputs,
        outputs: bnOut,
    }));
}

// ---------------------------------------------------------------------------
// Blender-parity geometry statement nodes (Wave 2, 2026-12-13): curated
// statement defs over std ops (opBoolean/opDeleteBodies pinned from the
// fetched boolean.fs/deleteBodies.fs) plus bnScaleElements, a composed
// Phase-0 helper wrapping opTransform+scaleUniformly (no std scale op).
// ---------------------------------------------------------------------------

const bnContextOut: CatalogPort[] = [port("context", "Context", "The context after the operation.")];

const BN_GEOMETRY: UtilityOverride[] = [
    {
        utilityId: "bnJoinGeometry",
        displayName: "bnJoinGeometry",
        kind: "statement",
        inputs: [
            port("operationType", "Enum", "Boolean operation.", "BooleanOperationType.UNION", "BooleanOperationType"),
            port("tools", "QueryList", "Tool bodies.", "qNothing()", "Query"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Join Geometry (union). Maps to FeatureScript opBoolean(context, id, { operationType, tools }).",
    },
    {
        utilityId: "bnDeleteGeometry",
        displayName: "bnDeleteGeometry",
        kind: "statement",
        inputs: [
            port("entities", "QueryList", "Entities to delete.", "qNothing()", "Query"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Delete Geometry. Maps to FeatureScript opDeleteBodies(context, id, { entities }).",
    },
    {
        utilityId: "bnDeleteFaces",
        displayName: "bnDeleteFaces",
        kind: "statement",
        inputs: [
            port("deleteFaces", "QueryList", "Faces to delete.", "qNothing()", "Query"),
            port("healType", "Enum", "How to close the void.", "DeleteFaceType.HEAL", "DeleteFaceType"),
            port("includeFillet", "Boolean", "Delete fillet faces too.", "true"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Delete Faces. Generated helper bnDeleteFaces wrapping opDeleteFace (healType translated to capVoid/leaveOpen, deleteFace.fs).",
    },
    {
        utilityId: "bnScaleElements",
        displayName: "bnScaleElements",
        kind: "statement",
        inputs: [
            port("entities", "QueryList", "Elements to scale.", "qNothing()", "Query"),
            num("scale", "Uniform scale factor.", "1"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Scale Elements (uniform, about origin). Generated helper bnScaleElements wrapping opTransform+scaleUniformly.",
    },
    // Blender-parity wave (2026-12-15): Transform/Rotate/Translate Elements.
    // All three compose over std opTransform (definition key "bodies", see
    // feature.fs transformResultIfNecessary) with transforms built from
    // transform.fs transform(linear,translation):53 / transform(translation)
    // :66 and vector.fs rotationMatrix3d(axis, angle):395.
    {
        utilityId: "bnTransformElements",
        displayName: "bnTransformElements",
        kind: "statement",
        inputs: [
            port("entities", "QueryList", "Elements to transform.", "qNothing()", "Query"),
            port("transform", "Transform", "Transform to apply.", "identityTransform()"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Transform Geometry (uniform transform). Generated helper bnTransformElements wrapping opTransform with a Transform input.",
    },
    {
        utilityId: "bnRotateElements",
        displayName: "bnRotateElements",
        kind: "statement",
        inputs: [
            port("entities", "QueryList", "Elements to rotate.", "qNothing()", "Query"),
            port("axis", "Vector", "Rotation axis.", "vector(0 * millimeter, 0 * millimeter, 1 * millimeter)"),
            port("angle", "ValueWithUnits", "Rotation angle.", "90 * degree"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Rotate Elements/Instances (uniform rotation about origin). Generated helper bnRotateElements wrapping opTransform+rotationMatrix3d.",
    },
    {
        utilityId: "bnTranslateElements",
        displayName: "bnTranslateElements",
        kind: "statement",
        inputs: [
            port("entities", "QueryList", "Elements to translate.", "qNothing()", "Query"),
            port("translation", "Vector", "Translation vector.", "vector(0 * millimeter, 0 * millimeter, 0 * millimeter)"),
        ],
        outputs: bnContextOut,
        tooltip: "Blender Translate Elements/Instances (uniform translation). Generated helper bnTranslateElements wrapping opTransform+transform(translation).",
    },
    {
        utilityId: "bnNewSketch",
        displayName: "bnNewSketch",
        kind: "statement",
        inputs: [
            port("sketchPlane", "Plane", "Sketch plane (wire a plane() node)."),
        ],
        outputs: [
            ...bnContextOut,
            port("id", "Id", "Sketch feature id (wire into bnSketchRegion)."),
            port("sketch", "Sketch", "Captured sketch; chain bnSk* builders from here."),
        ],
        tooltip: "New sketch on a plane. Capture statement: var sketch_<id> = newSketchOnPlane(context, id, { sketchPlane }) (Modeling/sketch).",
    },
];

/** Wave 3b sketch builders: Phase-0 value helpers returning the mutated
 *  Sketch, so entity construction chains as dataflow. Entity ids are
 *  editable string literals (unique per sketch). Signatures pinned from
 *  fetched sketch.fs (skPoint:304, skLineSegment:325, skCircle:445,
 *  skSolve:274) and query.fs (qSketchRegion:1790). */
const bnSketchPort = port("sketch", "Sketch", "The sketch to add to.");
const bnSketchOut: CatalogPort[] = [port("return", "Sketch", "The sketch (mutated).")];
const bnEntityId = (name: string, fallback: string) =>
    port(name, "String", "Sketch entity id (unique per sketch).", fallback);
const bnCoord = (name: string, description: string) =>
    port(name, "ValueWithUnits", description, "0 * millimeter");

export const BN_SKETCH: UtilityOverride[] = [
    {
        utilityId: "bnSkPoint",
        displayName: "bnSkPoint",
        kind: "value",
        inputs: [bnSketchPort, bnEntityId("pointId", '"point1"'), bnCoord("x", "X position."), bnCoord("y", "Y position.")],
        outputs: bnSketchOut,
        template: "bnSkPoint({sketch}, {pointId}, {x}, {y})",
        helper: {
            name: "bnSkPoint",
            source: `function bnSkPoint(sketch is Sketch, pointId is string, x is ValueWithUnits, y is ValueWithUnits) returns Sketch
{
\tskPoint(sketch, pointId, {"position" : vector(x, y)});
\treturn sketch;
}`,
        },
        tooltip: "Add a point to a sketch. Wraps skPoint(sketch, pointId, { position }) and returns the sketch.",
    },
    {
        utilityId: "bnSkLineSegment",
        displayName: "bnSkLineSegment",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("lineId", '"line1"'),
            bnCoord("startX", "Start X."), bnCoord("startY", "Start Y."),
            bnCoord("endX", "End X."), bnCoord("endY", "End Y."),
        ],
        outputs: bnSketchOut,
        template: "bnSkLineSegment({sketch}, {lineId}, {startX}, {startY}, {endX}, {endY})",
        helper: {
            name: "bnSkLineSegment",
            source: `function bnSkLineSegment(sketch is Sketch, lineId is string, startX is ValueWithUnits, startY is ValueWithUnits, endX is ValueWithUnits, endY is ValueWithUnits) returns Sketch
{
\tskLineSegment(sketch, lineId, {"start" : vector(startX, startY), "end" : vector(endX, endY)});
\treturn sketch;
}`,
        },
        tooltip: "Add a line segment to a sketch. Wraps skLineSegment(sketch, lineId, { start, end }) and returns the sketch.",
    },
    {
        utilityId: "bnSkCircle",
        displayName: "bnSkCircle",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("circleId", '"circle1"'),
            bnCoord("centerX", "Center X."), bnCoord("centerY", "Center Y."),
            port("radius", "ValueWithUnits", "Circle radius.", "1 * millimeter"),
        ],
        outputs: bnSketchOut,
        template: "bnSkCircle({sketch}, {circleId}, {centerX}, {centerY}, {radius})",
        helper: {
            name: "bnSkCircle",
            source: `function bnSkCircle(sketch is Sketch, circleId is string, centerX is ValueWithUnits, centerY is ValueWithUnits, radius is ValueWithUnits) returns Sketch
{
\tskCircle(sketch, circleId, {"center" : vector(centerX, centerY), "radius" : radius});
\treturn sketch;
}`,
        },
        tooltip: "Add a circle to a sketch. Wraps skCircle(sketch, circleId, { center, radius }) and returns the sketch.",
    },
    {
        utilityId: "bnSkSolve",
        displayName: "bnSkSolve",
        kind: "value",
        inputs: [bnSketchPort],
        outputs: bnSketchOut,
        template: "bnSkSolve({sketch})",
        helper: {
            name: "bnSkSolve",
            source: `function bnSkSolve(sketch is Sketch) returns Sketch
{
\t// skSolve is a statement in std (all call sites discard its
\t// result; it registers entities in the context). Returning its
\t// result here yielded undefined into the Sketch-typed downstream
\t// port and failed evaluation (live-proven 2026-12-14).
\tskSolve(sketch);
\treturn sketch;
}`,
        },
        tooltip: "Solve a sketch (required before its entities exist). Calls skSolve(sketch) as a statement, returns the sketch.",
    },
    {
        utilityId: "bnSkArc",
        displayName: "bnSkArc",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("arcId", '"arc1"'),
            bnCoord("startX", "Start X."), bnCoord("startY", "Start Y."),
            bnCoord("midX", "Mid (through) X."), bnCoord("midY", "Mid (through) Y."),
            bnCoord("endX", "End X."), bnCoord("endY", "End Y."),
        ],
        outputs: bnSketchOut,
        template: "bnSkArc({sketch}, {arcId}, {startX}, {startY}, {midX}, {midY}, {endX}, {endY})",
        helper: {
            name: "bnSkArc",
            source: `function bnSkArc(sketch is Sketch, arcId is string, startX is ValueWithUnits, startY is ValueWithUnits, midX is ValueWithUnits, midY is ValueWithUnits, endX is ValueWithUnits, endY is ValueWithUnits) returns Sketch
{
\tskArc(sketch, arcId, {"start" : vector(startX, startY), "mid" : vector(midX, midY), "end" : vector(endX, endY)});
\treturn sketch;
}`,
        },
        tooltip: "Add a circular arc through start/mid/end points. Wraps skArc and returns the sketch.",
    },
    {
        utilityId: "bnSkEllipse",
        displayName: "bnSkEllipse",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("ellipseId", '"ellipse1"'),
            bnCoord("centerX", "Center X."), bnCoord("centerY", "Center Y."),
            port("majorRadius", "ValueWithUnits", "Major radius.", "10 * millimeter"),
            port("minorRadius", "ValueWithUnits", "Minor radius.", "5 * millimeter"),
        ],
        outputs: bnSketchOut,
        template: "bnSkEllipse({sketch}, {ellipseId}, {centerX}, {centerY}, {majorRadius}, {minorRadius})",
        helper: {
            name: "bnSkEllipse",
            source: `function bnSkEllipse(sketch is Sketch, ellipseId is string, centerX is ValueWithUnits, centerY is ValueWithUnits, majorRadius is ValueWithUnits, minorRadius is ValueWithUnits) returns Sketch
{
\tconst majorAxis = vector(centerX + majorRadius, centerY);
\tskEllipse(sketch, ellipseId, {"center" : vector(centerX, centerY), "majorAxis" : majorAxis, "majorRadius" : majorRadius, "minorRadius" : minorRadius});
\treturn sketch;
}`,
        },
        tooltip: "Add an axis-aligned ellipse (major axis along +X from centre). Wraps skEllipse and returns the sketch.",
    },
    {
        utilityId: "bnSkEllipticalArc",
        displayName: "bnSkEllipticalArc",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("arcId", '"arc1"'),
            bnCoord("centerX", "Center X."), bnCoord("centerY", "Center Y."),
            bnCoord("majorEndX", "Major-axis end X."), bnCoord("majorEndY", "Major-axis end Y."),
            port("minorRadius", "ValueWithUnits", "Minor radius.", "5 * millimeter"),
            port("majorRadius", "ValueWithUnits", "Major radius.", "10 * millimeter"),
            port("startParameter", "number", "Start parameter (radians).", "0"),
            port("endParameter", "number", "End parameter (radians).", "6.28318530718"),
        ],
        outputs: bnSketchOut,
        template: "bnSkEllipticalArc({sketch}, {arcId}, {centerX}, {centerY}, {majorEndX}, {majorEndY}, {minorRadius}, {majorRadius}, {startParameter}, {endParameter})",
        helper: {
            name: "bnSkEllipticalArc",
            source: `function bnSkEllipticalArc(sketch is Sketch, arcId is string, centerX is ValueWithUnits, centerY is ValueWithUnits, majorEndX is ValueWithUnits, majorEndY is ValueWithUnits, minorRadius is ValueWithUnits, majorRadius is ValueWithUnits, startParameter is number, endParameter is number) returns Sketch
{
\tskEllipticalArc(sketch, arcId, {"center" : vector(centerX, centerY), "majorAxis" : vector(majorEndX, majorEndY), "minorRadius" : minorRadius, "majorRadius" : majorRadius, "startParameter" : startParameter, "endParameter" : endParameter});
\treturn sketch;
}`,
        },
        tooltip: "Add an elliptical arc between parameters. Wraps skEllipticalArc and returns the sketch.",
    },
    {
        utilityId: "bnSkRectangle",
        displayName: "bnSkRectangle",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("rectangleId", '"rect1"'),
            bnCoord("firstX", "First corner X."), bnCoord("firstY", "First corner Y."),
            bnCoord("secondX", "Second corner X."), bnCoord("secondY", "Second corner Y."),
        ],
        outputs: bnSketchOut,
        template: "bnSkRectangle({sketch}, {rectangleId}, {firstX}, {firstY}, {secondX}, {secondY})",
        helper: {
            name: "bnSkRectangle",
            source: `function bnSkRectangle(sketch is Sketch, rectangleId is string, firstX is ValueWithUnits, firstY is ValueWithUnits, secondX is ValueWithUnits, secondY is ValueWithUnits) returns Sketch
{
\tskRectangle(sketch, rectangleId, {"firstCorner" : vector(firstX, firstY), "secondCorner" : vector(secondX, secondY)});
\treturn sketch;
}`,
        },
        tooltip: "Add an axis-aligned rectangle from two corners. Wraps skRectangle (four line segments) and returns the sketch.",
    },
    {
        utilityId: "bnSkPolyline",
        displayName: "bnSkPolyline",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("polylineId", '"poly1"'),
            port("points", "array", "Polyline vertices (Vector2d each).", "[vector(0 * millimeter, 0 * millimeter), vector(10 * millimeter, 0 * millimeter)]", "Vector"),
        ],
        outputs: bnSketchOut,
        template: "bnSkPolyline({sketch}, {polylineId}, {points})",
        helper: {
            name: "bnSkPolyline",
            source: `function bnSkPolyline(sketch is Sketch, polylineId is string, points is array) returns Sketch
{
\tskPolyline(sketch, polylineId, {"points" : points});
\treturn sketch;
}`,
        },
        tooltip: "Add a polyline through Vector points. Wraps skPolyline and returns the sketch.",
    },
    {
        // Wave 4n (owner 2026-12-15): drawn curves. The `points` port carries
        // a SketchPoints pad control (draw/drag points on the node); the
        // literal formats to a vector array. Closed fit splines repeat the
        // first point last (skFitSpline docs: start==end closes the spline).
        utilityId: "bnSkFitSpline",
        displayName: "bnSkFitSpline",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("splineId", '"spline1"'),
            port("points", "array", "Spline points (Vector2d each) — draw them on the pad.", "[vector(0 * millimeter, 0 * millimeter), vector(10 * millimeter, 5 * millimeter), vector(20 * millimeter, 0 * millimeter)]", "Vector"),
        ],
        outputs: bnSketchOut,
        template: "bnSkFitSpline({sketch}, {splineId}, {points})",
        helper: {
            name: "bnSkFitSpline",
            source: `function bnSkFitSpline(sketch is Sketch, splineId is string, points is array) returns Sketch
{
\tskFitSpline(sketch, splineId, {"points" : points});
\treturn sketch;
}`,
        },
        tooltip: "Add a fitted spline through the drawn points. Wraps skFitSpline and returns the sketch.",
    },
    {
        utilityId: "bnSkBezier",
        displayName: "bnSkBezier",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("bezierId", '"bezier1"'),
            port("points", "array", "Bezier control points (Vector2d each) — draw them on the pad.", "[vector(0 * millimeter, 0 * millimeter), vector(10 * millimeter, 10 * millimeter), vector(20 * millimeter, 0 * millimeter)]", "Vector"),
        ],
        outputs: bnSketchOut,
        template: "bnSkBezier({sketch}, {bezierId}, {points})",
        helper: {
            name: "bnSkBezier",
            source: `function bnSkBezier(sketch is Sketch, bezierId is string, points is array) returns Sketch
{
\tskBezier(sketch, bezierId, {"points" : points});
\treturn sketch;
}`,
        },
        tooltip: "Add a Bezier curve through the drawn control points. Wraps skBezier and returns the sketch.",
    },
    {
        utilityId: "bnSkRegularPolygon",
        displayName: "bnSkRegularPolygon",
        kind: "value",
        inputs: [
            bnSketchPort,
            bnEntityId("polygonId", '"polygon1"'),
            bnCoord("centerX", "Center X."), bnCoord("centerY", "Center Y."),
            bnCoord("firstVertexX", "First vertex X."), bnCoord("firstVertexY", "First vertex Y."),
            port("sides", "number", "Side count (integer > 2).", "6"),
        ],
        outputs: bnSketchOut,
        template: "bnSkRegularPolygon({sketch}, {polygonId}, {centerX}, {centerY}, {firstVertexX}, {firstVertexY}, {sides})",
        helper: {
            name: "bnSkRegularPolygon",
            source: `function bnSkRegularPolygon(sketch is Sketch, polygonId is string, centerX is ValueWithUnits, centerY is ValueWithUnits, firstVertexX is ValueWithUnits, firstVertexY is ValueWithUnits, sides is number) returns Sketch
{
\tskRegularPolygon(sketch, polygonId, {"center" : vector(centerX, centerY), "firstVertex" : vector(firstVertexX, firstVertexY), "sides" : sides});
\treturn sketch;
}`,
        },
        tooltip: "Add a regular polygon (centre + first vertex + side count). Wraps skRegularPolygon and returns the sketch.",
    },
    {
        utilityId: "bnSketchRegion",
        displayName: "bnSketchRegion",
        kind: "value",
        inputs: [
            port("sketch", "Sketch", "The solved sketch (consumed to force solve ordering)."),
            port("featureId", "Id", "Sketch feature id (wire bnNewSketch id output)."),
        ],
        outputs: [port("return", "Query", "The sketch region query (e.g. extrude entities).")],
        template: "bnSketchRegion({sketch}, {featureId})",
        helper: {
            name: "bnSketchRegion",
            source: `function bnSketchRegion(sketch is Sketch, featureId is Id) returns Query
{
\treturn qSketchRegion(featureId);
}`,
        },
        tooltip: "Sketch region query. Wraps qSketchRegion(featureId); the sketch input forces the bnSk* chain (incl. bnSkSolve) to emit first.",
    },
    {
        utilityId: "bnSketchPoints",
        displayName: "bnSketchPoints",
        kind: "value",
        inputs: [
            port("sketch", "Sketch", "The solved sketch (consumed to force solve ordering)."),
            port("featureId", "Id", "Sketch feature id (wire bnNewSketch id output)."),
        ],
        outputs: [port("return", "Query", "All entities created by the sketch (regions, points, wire bodies).")],
        template: "bnSketchPoints({sketch}, {featureId})",
        helper: {
            name: "bnSketchPoints",
            source: `function bnSketchPoints(sketch is Sketch, featureId is Id) returns Query
{
	return qCreatedBy(featureId);
}`,
        },
        tooltip: "Sketch points/entities query. Wraps the 1-arg qCreatedBy(featureId), which returns sketch regions, points and wire bodies — the typed overloads miss sketch points.",
    },
];

/** Synthetic palette entries for the bn sketch builders. */
export function bnSketchEntries(): CatalogEntry[] {
    return BN_SKETCH.map((s) => ({
        key: `${s.utilityId}::bn`,
        name: s.utilityId,
        category: "Sketch",
        file: s.utilityId,
        descriptor: "bn",
        signature: s.tooltip,
        description: s.tooltip,
        kind: "value" as const,
        nodeable: true,
        utilityId: s.utilityId,
        inputs: s.inputs,
        outputs: s.outputs,
    }));
}

/** Greyed-out deferred Blender-parity features (Wave 4). Each reason
 *  cites the probe that deferred it; the palette shows these disabled
 *  with the reason instead of hiding them entirely. */
const BN_BLOCKED: Array<{ name: string; category: string; reason: string }> = [
    {
        name: "bnEulerToQuaternion",
        category: "Math",
        reason: "Deferred: the standard library has no quaternion type or Euler conversions (probed 2026-12-13). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnQuaternionToEuler",
        category: "Math",
        reason: "Deferred: the standard library has no quaternion type or Euler conversions (probed 2026-12-13). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnResampleCurve",
        category: "Modeling",
        reason: "Deferred: no std resample operation exists (probed 2026-12-13); sweep-based mesh generation covers the probed cases.",
    },
    {
        name: "bnSubdivideCurve",
        category: "Modeling",
        reason: "Deferred: no std subdivide operation exists (probed 2026-12-13); edit-curve surgery is research-grade.",
    },
    {
        name: "bnReverseCurve",
        category: "Modeling",
        reason: "Deferred: no std curve-reverse operation exists (probed 2026-12-13).",
    },
    {
        name: "bnTrimCurve",
        category: "Modeling",
        reason: "Deferred: no std curve-trim operation exists (probed 2026-12-13); bspline surgery is research-grade.",
    },
    // Wave 1 (2026-12-15): plan-promised names that were silently absent
    // get honest grey-outs instead of missing palette entries.
    {
        name: "bnAxesToTransform",
        category: "Vector",
        reason: "Deferred: not yet implemented (Wave 4). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnCombineTransform",
        category: "Vector",
        reason: "Deferred: not yet implemented (Wave 4). Chain bnTransformPoint/bnTransformDirection instead.",
    },
    {
        name: "bnSeparateTransform",
        category: "Vector",
        reason: "Deferred: not yet implemented (Wave 4).",
    },
    {
        name: "bnEulerToTransform",
        category: "Math",
        reason: "Deferred: the standard library has no Euler type (probed 2026-12-13). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnTransformToEuler",
        category: "Math",
        reason: "Deferred: the standard library has no Euler type (probed 2026-12-13). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnQuaternionToTransform",
        category: "Math",
        reason: "Deferred: the standard library has no quaternion type (probed 2026-12-13). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnTransformToQuaternion",
        category: "Math",
        reason: "Deferred: the standard library has no quaternion type (probed 2026-12-13). Use bnAxisAngleToTransform.",
    },
    {
        name: "bnVectorDistance",
        category: "Vector",
        reason: "Deferred: not yet implemented (Wave 4). Use bnVectorLength on a difference vector.",
    },
    {
        name: "bnMod",
        category: "Math",
        reason: "Deferred: use bnModFloor/bnModTrunc, or a Math expression with %.",
    },
    {
        name: "bnSkCoincident",
        category: "Sketch",
        reason: "Deferred: sketch constraint helpers beyond bnSkSolve are Wave 4.",
    },
    // Parity wave (2026-12-15): candidates verified against std sources
    // and found not composable; greyed out instead of silently absent.
    {
        name: "bnConvexHull",
        category: "Modeling",
        reason: "Deferred: no std convex-hull/Delaunay operation exists (primitives.fs/sketch.fs grepped 2026-12-15; only evEdgeConvexity classification). Not composable from op calls.",
    },
    {
        name: "bnSortElements",
        category: "Modeling",
        reason: "Deferred: std has no Query-ordering constructor — evaluateQuery (query.fs:2191) returns transient entities but no q* rebuilds a sorted Query, so sort-by-measure cannot be expressed as a Query port.",
    },
    {
        name: "bnShuffleElements",
        category: "Modeling",
        reason: "Deferred: no std Query-ordering constructor (see bnSortElements); FeatureScript has no seeded shuffle for Queries.",
    },
    {
        name: "bnPointsToVertices",
        category: "Modeling",
        reason: "Deferred: no std Query-from-point constructor (query.fs has no qVertex-from-position; evVertexPoint evaluate.fs:1313 only reads existing vertices). Use bnSkPoint + bnSketchPoints for sketch points.",
    },
    {
        name: "bnMergeByDistance",
        category: "Modeling",
        reason: "Deferred: no std merge/weld-vertices operation exists (kernel merges on boolean/extrude only); not composable from op calls.",
    },
    {
        name: "bnDistributePointsOnFaces",
        category: "Modeling",
        reason: "Deferred: no std face-sampling/distribution operation exists; evFaceTangentPlanes evaluates given parameters but cannot generate a point distribution.",
    },
];

/** Disabled palette entries for the deferred bn features above. */
export function bnBlockedEntries(): CatalogEntry[] {
    return BN_BLOCKED.map((b) => ({
        key: `${b.name}::bn-blocked`,
        name: b.name,
        category: b.category,
        file: b.name,
        descriptor: "bn",
        signature: "not available",
        description: b.reason,
        kind: "value" as const,
        nodeable: false,
        blockedReason: b.reason,
        inputs: [],
        outputs: [],
    }));
}

/** Synthetic palette entries for the bn geometry statement nodes. */
export function bnGeometryEntries(): CatalogEntry[] {
    return BN_GEOMETRY.map((s) => ({
        key: `${s.utilityId}::bn`,
        name: s.utilityId,
        category: "Modeling",
        file: s.utilityId,
        descriptor: "bn",
        signature: s.tooltip,
        description: s.tooltip,
        kind: "statement" as const,
        nodeable: true,
        utilityId: s.utilityId,
        inputs: s.inputs,
        outputs: s.outputs,
    }));
}

/** Blender Bound Box (2026-12-15): value wrapper over std evBox3d
 *  (evaluate.fs:195, arg {"topology": Query} -> Box3d built from
 *  minCorner/maxCorner at evaluate.fs:204). */
export const BN_BOUND_BOX: UtilityOverride[] = [
    {
        utilityId: "bnBoundBox",
        displayName: "bnBoundBox",
        kind: "value",
        inputs: [
            port("context", "Context", "Feature context (wire a context output)."),
            port("topology", "Query", "Topology to bound."),
        ],
        outputs: [port("return", "Box3d", "Bounding box of the topology.")],
        template: "bnBoundBox({context}, {topology})",
        helper: {
            name: "bnBoundBox",
            source: `function bnBoundBox(context is Context, topology is Query) returns Box3d
{
\treturn evBox3d(context, {"topology" : topology});
}`,
        },
        tooltip: "Blender Bound Box. Generated helper bnBoundBox wrapping evBox3d(context, { topology }) (Modeling/evaluate).",
    },
];

/** Synthetic palette entries for the bn bound-box value helper. */
export function bnBoundBoxEntries(): CatalogEntry[] {
    return BN_BOUND_BOX.map((s) => ({
        key: `${s.utilityId}::bn`,
        name: s.utilityId,
        category: "Modeling",
        file: s.utilityId,
        descriptor: "bn",
        signature: s.template ?? s.utilityId,
        description: s.tooltip,
        kind: "value" as const,
        nodeable: true,
        utilityId: s.utilityId,
        inputs: s.inputs,
        outputs: s.outputs,
    }));
}

export const UTILITY_OVERRIDES: Readonly<Record<string, UtilityOverride>> = {
    ...BN_SCALAR_OVERRIDES,
    ...BN_VECTOR_OVERRIDES,
    ...Object.fromEntries(BN_GEOMETRY.map((s) => [`${s.utilityId}::bn`, s])),
    ...Object.fromEntries(BN_SKETCH.map((s) => [`${s.utilityId}::bn`, s])),
    ...Object.fromEntries(BN_BOUND_BOX.map((s) => [`${s.utilityId}::bn`, s])),
    'vector::': {
        utilityId: 'vector',
        displayName: 'vector',
        kind: 'value',
        inputs: [
            port('x', 'ValueWithUnits', 'X component (length).', '0 * millimeter', 'x'),
            port('y', 'ValueWithUnits', 'Y component (length).', '0 * millimeter', 'y'),
            port('z', 'ValueWithUnits', 'Z component (length).', '0 * millimeter', 'z'),
        ],
        outputs: [port('return', 'Vector', 'Constructed 3D vector.')],
        tooltip: 'Maps to FeatureScript vector(x, y, z) (Math/vector).',
    },
    'cross::': {
        utilityId: 'cross',
        displayName: 'cross',
        kind: 'value',
        inputs: [port('vector1', 'Vector', 'First vector.'), port('vector2', 'Vector', 'Second vector.')],
        outputs: [port('return', 'Vector', 'Cross product of vector1 and vector2.')],
        tooltip: 'Maps to FeatureScript cross(vector1, vector2) (Math/vector).',
    },
    'normalize::': {
        utilityId: 'normalize',
        displayName: 'normalize',
        kind: 'value',
        inputs: [port('vector', 'Vector', 'Vector to normalize (throws if zero-length).')],
        outputs: [port('return', 'Vector', 'Unitless normalized vector.')],
        tooltip: 'Maps to FeatureScript normalize(vector) (Math/vector).',
    },
    'perpendicularVector::': {
        utilityId: 'perpendicularVector',
        displayName: 'perpendicularVector',
        kind: 'value',
        inputs: [port('vec', 'Vector', 'Input vector.')],
        outputs: [port('return', 'Vector', 'A perpendicular vector (arbitrary but consistent choice).')],
        tooltip: 'Maps to FeatureScript perpendicularVector(vec) (Math/vector).',
    },
    'matrix::': {
        utilityId: 'matrix',
        displayName: 'matrix',
        kind: 'value',
        inputs: [port('value', 'array', 'Two-dimensional array cast to a matrix.', '[[1, 0, 0], [0, 1, 0], [0, 0, 1]]', 'array')],
        outputs: [port('return', 'Matrix', 'Matrix built from the array.')],
        tooltip: 'Maps to FeatureScript matrix(value) (Math/matrix).',
    },
    'identityMatrix::': {
        utilityId: 'identityMatrix',
        displayName: 'identityMatrix',
        kind: 'value',
        inputs: [port('size', 'number', 'Dimension of the identity matrix.', '3')],
        outputs: [port('return', 'Matrix', 'Identity matrix of the given dimension.')],
        tooltip: 'Maps to FeatureScript identityMatrix(size) (Math/matrix).',
    },
    'diagonalMatrix::': {
        utilityId: 'diagonalMatrix',
        displayName: 'diagonalMatrix',
        kind: 'value',
        inputs: [port('diagonalValues', 'array', 'Diagonal values; builds an n x n matrix.', '[1, 1, 1]', 'array')],
        outputs: [port('return', 'Matrix', 'Diagonal matrix.')],
        tooltip: 'Maps to FeatureScript diagonalMatrix(diagonalValues) (Math/matrix).',
    },
    'rotationMatrix3d::': {
        utilityId: 'rotationMatrix3d',
        displayName: 'rotationMatrix3d',
        kind: 'value',
        inputs: [
            port('axis', 'Vector', 'Rotation axis.'),
            port('angle', 'ValueWithUnits', 'Counterclockwise rotation angle about the axis.', '0 * radian'),
        ],
        outputs: [port('return', 'Matrix', '3D rotation matrix (axis-angle overload).')],
        tooltip:
            'Maps to FeatureScript rotationMatrix3d(axis, angle) (Math/vector, axis-angle overload; ' +
            'the from/to Vector overload is a different node form).',
    },
    'transform::': {
        utilityId: 'transform',
        displayName: 'transform',
        kind: 'value',
        inputs: [
            port('linear', 'Matrix', 'Rotation/scaling matrix.', 'identityMatrix(3)'),
            port('translation', 'Vector', 'Translation vector.', 'vector(0 * millimeter, 0 * millimeter, 0 * millimeter)'),
        ],
        outputs: [port('return', 'Transform', 'Constructed transform.')],
        tooltip: 'Maps to FeatureScript transform(linear, translation) (Math/transform).',
    },
    'opTransform::': {
        utilityId: 'opTransform',
        displayName: 'opTransform',
        kind: 'statement',
        inputs: [
            port('bodies', 'QueryList', 'Bodies to transform.', 'qNothing()', 'Query'),
            port('transform', 'Transform', 'The transform to apply.'),
        ],
        outputs: [port('context', 'Context', 'The context after the transform.')],
        tooltip: 'Maps to FeatureScript opTransform(context, id, { bodies, transform }) (Modeling/geomOperations).',
    },
    // Query family (#102): the scraped ports are named, but entityType is an
    // Enum with no defaultLiteral, so an unconnected input generated the
    // bare identifier `entityType` (invalid FeatureScript). Curate the ports
    // with explicit names and an EntityType.BODY default — wire an enum
    // node or edit the literal for EDGE/FACE/VERTEX.
    'qCreatedBy::': {
        utilityId: 'qCreatedBy',
        displayName: 'qCreatedBy',
        kind: 'value',
        inputs: [
            port('featureId', 'Id', 'Id of the feature/operation that created the entities (wire an operation Id output here).', undefined, 'Id'),
            port('entityType', 'Enum', 'Entity type to query.', 'EntityType.BODY', 'EntityType'),
        ],
        outputs: [port('return', 'Query', 'Entities created by the feature.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qCreatedBy(featureId, entityType) (Modeling/query).',
    },
    // Scraped qUnion entry is untyped (subqueries: Unknown, return:
    // QueryList) and palette-hidden; the std signature is
    // qUnion(subqueries is array) returns Query (query.fs:1128), with
    // 2-/3-arg Query overloads. Curated array form (golfball corpus):
    // multi-tool booleans need one Query unioning N subqueries.
    'qUnion::': {
        utilityId: 'qUnion',
        displayName: 'qUnion',
        kind: 'value',
        inputs: [
            // 'array' (not 'QueryList'): QueryList normalizes to scalar Query,
            // and checkCompatibility refuses array->non-array, which dropped
            // array-literal wires on load (knob harness). array<unknown>
            // accepts array<Query> and emits the array variable verbatim.
            port('subqueries', 'array', 'Subqueries to union (wire an array of Query).'),
        ],
        outputs: [port('return', 'Query', 'Union of the subqueries.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qUnion(subqueries) (Modeling/query).',
    },
    // Scraped plane() entry is untyped; std signature pinned from
    // sketch.fs @eg: plane(origin, normal) — e.g.
    // plane(vector(0,0,0) * inch, vector(0,0,1)) for world XY.
    'plane::': {
        utilityId: 'plane',
        displayName: 'plane',
        kind: 'value',
        inputs: [
            port('origin', 'Vector', 'Plane origin.'),
            port('normal', 'Vector', 'Plane normal direction.'),
        ],
        outputs: [port('return', 'Plane', 'The constructed plane.')],
        template: 'plane({origin}, {normal})',
        tooltip: 'Maps to FeatureScript plane(origin, normal) (Math).',
    },
    // Wave 4c (nodelib P1-3): curated overrides for scraped-untyped query
    // functions (std signatures pinned from query.fs). Map-pattern forms
    // (qHasAttributeWithValueMatching/qAttributeFilter/qAttributeQuery)
    // stay hidden — a map literal is not authorable as a node port value.
    'qIntersection::': {
        utilityId: 'qIntersection',
        displayName: 'qIntersection',
        kind: 'value',
        inputs: [
            port('subqueries', 'array', 'Subqueries to intersect (wire an array of Query).'),
        ],
        outputs: [port('return', 'Query', 'Intersection of the subqueries.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qIntersection(subqueries) (Modeling/query).',
    },
    'qHasAttributeWithValue::': {
        utilityId: 'qHasAttributeWithValue',
        displayName: 'qHasAttributeWithValue',
        kind: 'value',
        inputs: [
            port('name', 'String', 'Attribute name to match.', '""'),
            port('value', 'String', 'Attribute value to match.', '""'),
        ],
        outputs: [port('return', 'Query', 'Query filter matching the attribute.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qHasAttributeWithValue(name, value) filter (Modeling/query).',
    },
    'qPatternInstances::': {
        utilityId: 'qPatternInstances',
        displayName: 'qPatternInstances',
        kind: 'value',
        inputs: [
            port('featureId', 'Id', 'Id of the pattern feature.', undefined, 'Id'),
            port('instanceNames', 'array', 'Pattern instance names.', undefined, 'String'),
            port('entityType', 'Enum', 'Entity type to query.', 'EntityType.BODY', 'EntityType'),
        ],
        outputs: [port('return', 'Query', 'Entities in the named pattern instances.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qPatternInstances(featureId, instanceNames, entityType) (Modeling/query).',
    },
    'qSplitBy::': {
        utilityId: 'qSplitBy',
        displayName: 'qSplitBy',
        kind: 'value',
        inputs: [
            port('featureId', 'Id', 'Id of the splitting feature.', undefined, 'Id'),
            port('entityType', 'Enum', 'Entity type to query.', 'EntityType.BODY', 'EntityType'),
            port('backBody', 'Boolean', 'Whether to take the back body.', 'false'),
        ],
        outputs: [port('return', 'Query', 'Entities on one side of the split.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qSplitBy(featureId, entityType, backBody) (Modeling/query).',
    },
    'sketchEntityQuery::': {
        utilityId: 'sketchEntityQuery',
        displayName: 'sketchEntityQuery',
        kind: 'value',
        inputs: [
            port('operationId', 'Id', 'Sketch operation id.', undefined, 'Id'),
            port('entityType', 'Enum', 'Entity type to query.', 'EntityType.BODY', 'EntityType'),
            port('sketchEntityId', 'String', 'Sketch entity id.', '""'),
        ],
        outputs: [port('return', 'Query', 'The sketch entity as a query.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript sketchEntityQuery(operationId, entityType, sketchEntityId) (Modeling/query).',
    },
    'evaluateQuery::': {
        utilityId: 'evaluateQuery',
        displayName: 'evaluateQuery',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('query', 'Query', 'Query to evaluate.'),
        ],
        outputs: [port('return', 'array', 'Evaluated entities.')],
        tooltip: 'Maps to FeatureScript evaluateQuery(context, query) (Modeling/query).',
    },
    // Wave 4d (nodelib P1-1 subset): curated ev* read nodes. std shape is
    // uniformly (context, arg is map); each entry pins its arg keys from
    // evaluate.fs preconditions. Remaining ev* stay palette-hidden.
    'evArea::': {
        utilityId: 'evArea',
        displayName: 'evArea',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities to measure (faces).'),
        ],
        outputs: [port('return', 'ValueWithUnits', 'Total face area (approximate).')],
        template: 'evArea({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript evArea(context, arg) (Modeling/evaluate).',
    },
    'evLength::': {
        utilityId: 'evLength',
        displayName: 'evLength',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities to measure (edges).'),
        ],
        outputs: [port('return', 'ValueWithUnits', 'Total edge length (approximate).')],
        template: 'evLength({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript evLength(context, arg) (Modeling/evaluate).',
    },
    'evVolume::': {
        utilityId: 'evVolume',
        displayName: 'evVolume',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities to measure (bodies).'),
        ],
        outputs: [port('return', 'ValueWithUnits', 'Total solid volume (approximate).')],
        template: 'evVolume({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript evVolume(context, arg) (Modeling/evaluate).',
    },
    'evApproximateCentroid::': {
        utilityId: 'evApproximateCentroid',
        displayName: 'evApproximateCentroid',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities whose centroid is wanted.'),
        ],
        outputs: [port('return', 'Vector', 'Approximate centroid.')],
        template: 'evApproximateCentroid({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript evApproximateCentroid(context, arg) (Modeling/evaluate).',
    },
    'evApproximateMassProperties::': {
        utilityId: 'evApproximateMassProperties',
        displayName: 'evApproximateMassProperties',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities to weigh.'),
            port('density', 'ValueWithUnits', 'Material density.', '1000 * kilogram / meter^3'),
        ],
        outputs: [port('return', 'MassProperties', 'Approximate mass properties (mass, centroid, inertia).')],
        template: 'evApproximateMassProperties({context}, {"entities" : {entities}, "density" : {density}})',
        tooltip: 'Maps to FeatureScript evApproximateMassProperties(context, arg) (Modeling/evaluate).',
    },
    'evBox3d::': {
        utilityId: 'evBox3d',
        displayName: 'evBox3d',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('topology', 'Query', 'Topology to bound.'),
        ],
        outputs: [port('return', 'Box3d', 'Bounding box.')],
        template: 'evBox3d({context}, {"topology" : {topology}})',
        tooltip: 'Maps to FeatureScript evBox3d(context, arg) (Modeling/evaluate).',
    },
    // Wave 4e (nodelib P1-1 continued): single-Query-arg ev* reads pinned
    // from evaluate.fs preconditions. Remaining ev* take parameter arrays,
    // deviation/mesh shapes, or unitless tolerances — still palette-hidden.
    'evAxis::': {
        utilityId: 'evAxis',
        displayName: 'evAxis',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('axis', 'Query', 'Axis entity to read.'),
        ],
        outputs: [port('return', 'Line', 'Axis line of the queried entity.')],
        template: 'evAxis({context}, {"axis" : {axis}})',
        tooltip: 'Maps to FeatureScript evAxis(context, arg) (Modeling/evaluate).',
    },
    'evCornerType::': {
        utilityId: 'evCornerType',
        displayName: 'evCornerType',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('vertex', 'Query', 'Vertex to classify.'),
        ],
        outputs: [port('return', 'map', 'Corner type map for a vertex.')],
        template: 'evCornerType({context}, {"vertex" : {vertex}})',
        tooltip: 'Maps to FeatureScript evCornerType(context, arg) (Modeling/evaluate).',
    },
    'evEdgeConvexity::': {
        utilityId: 'evEdgeConvexity',
        displayName: 'evEdgeConvexity',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to classify.'),
        ],
        outputs: [port('return', 'EdgeConvexityType', 'Convexity classification of an edge.')],
        template: 'evEdgeConvexity({context}, {"edge" : {edge}})',
        tooltip: 'Maps to FeatureScript evEdgeConvexity(context, arg) (Modeling/evaluate).',
    },
    'evFilletRadius::': {
        utilityId: 'evFilletRadius',
        displayName: 'evFilletRadius',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Fillet face to measure.'),
        ],
        outputs: [port('return', 'ValueWithUnits', 'Radius of a fillet face.')],
        template: 'evFilletRadius({context}, {"face" : {face}})',
        tooltip: 'Maps to FeatureScript evFilletRadius(context, arg) (Modeling/evaluate).',
    },
    'evLine::': {
        utilityId: 'evLine',
        displayName: 'evLine',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to read.'),
        ],
        outputs: [port('return', 'Line', 'Line underlying an edge.')],
        template: 'evLine({context}, {"edge" : {edge}})',
        tooltip: 'Maps to FeatureScript evLine(context, arg) (Modeling/evaluate).',
    },
    'evPlane::': {
        utilityId: 'evPlane',
        displayName: 'evPlane',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to read.'),
        ],
        outputs: [port('return', 'Plane', 'Plane underlying a face.')],
        template: 'evPlane({context}, {"face" : {face}})',
        tooltip: 'Maps to FeatureScript evPlane(context, arg) (Modeling/evaluate).',
    },
    'evPlanarEdge::': {
        utilityId: 'evPlanarEdge',
        displayName: 'evPlanarEdge',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to read.'),
        ],
        outputs: [port('return', 'Plane', 'Plane containing a planar edge.')],
        template: 'evPlanarEdge({context}, {"edge" : {edge}})',
        tooltip: 'Maps to FeatureScript evPlanarEdge(context, arg) (Modeling/evaluate).',
    },
    'evVertexPoint::': {
        utilityId: 'evVertexPoint',
        displayName: 'evVertexPoint',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('vertex', 'Query', 'Vertex to locate.'),
        ],
        outputs: [port('return', 'Vector', 'Position of a vertex.')],
        template: 'evVertexPoint({context}, {"vertex" : {vertex}})',
        tooltip: 'Maps to FeatureScript evVertexPoint(context, arg) (Modeling/evaluate).',
    },
    'evOwnerSketchPlane::': {
        utilityId: 'evOwnerSketchPlane',
        displayName: 'evOwnerSketchPlane',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entity', 'Query', 'Sketch entity to look up.'),
            port('checkAllEntities', 'Boolean', 'Check all entities (default false).', 'false'),
        ],
        outputs: [port('return', 'Plane', 'Plane of the sketch owning an entity.')],
        template: 'evOwnerSketchPlane({context}, {"entity" : {entity}, "checkAllEntities" : {checkAllEntities}})',
        tooltip: 'Maps to FeatureScript evOwnerSketchPlane(context, arg) (Modeling/evaluate).',
    },
    'evFaceTangentPlane::': {
        utilityId: 'evFaceTangentPlane',
        displayName: 'evFaceTangentPlane',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to evaluate.'),
            port('parameter', 'Vector', 'Surface parameter (u, v).'),
        ],
        outputs: [port('return', 'Plane', 'Tangent plane at a face parameter.')],
        template: 'evFaceTangentPlane({context}, {"face" : {face}, "parameter" : {parameter}})',
        tooltip: 'Maps to FeatureScript evFaceTangentPlane(context, arg) (Modeling/evaluate).',
    },
    'evSurfaceDefinition::': {
        utilityId: 'evSurfaceDefinition',
        displayName: 'evSurfaceDefinition',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to describe.'),
            port('returnBSplinesAsOther', 'Boolean', 'Return B-splines as Other (default false).', 'false'),
        ],
        outputs: [port('return', 'map', 'Underlying surface definition of a face.')],
        template: 'evSurfaceDefinition({context}, {"face" : {face}, "returnBSplinesAsOther" : {returnBSplinesAsOther}})',
        tooltip: 'Maps to FeatureScript evSurfaceDefinition(context, arg) (Modeling/evaluate).',
    },
    'evCurveDefinition::': {
        utilityId: 'evCurveDefinition',
        displayName: 'evCurveDefinition',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to describe.'),
            port('returnBSplinesAsOther', 'Boolean', 'Return B-splines as Other (default false).', 'false'),
        ],
        outputs: [port('return', 'map', 'Underlying curve definition of an edge.')],
        template: 'evCurveDefinition({context}, {"edge" : {edge}, "returnBSplinesAsOther" : {returnBSplinesAsOther}})',
        tooltip: 'Maps to FeatureScript evCurveDefinition(context, arg) (Modeling/evaluate).',
    },
    // Wave 4f (nodelib P1-1 continued): parameter-bearing ev* reads.
    // evDistance sides are polymorphic in std; curated as Query/Query.
    'evEdgeTangentLine::': {
        utilityId: 'evEdgeTangentLine',
        displayName: 'evEdgeTangentLine',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate.'),
            port('parameter', 'number', 'Point along the curve, 0..1.', '0.5'),
        ],
        outputs: [port('return', 'Line', 'Tangent line at the parameter.')],
        template: 'evEdgeTangentLine({context}, {"edge" : {edge}, "parameter" : {parameter}})',
        tooltip: 'Maps to FeatureScript evEdgeTangentLine(context, arg) (Modeling/evaluate).',
    },
    'evDistance::': {
        utilityId: 'evDistance',
        displayName: 'evDistance',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('side0', 'Query', 'First side (query form).'),
            port('side1', 'Query', 'Second side (query form).'),
            port('extendSide0', 'Boolean', 'Extend first-side edges/faces (default false).', 'false'),
            port('extendSide1', 'Boolean', 'Extend second-side edges/faces (default false).', 'false'),
            port('maximum', 'Boolean', 'Maximum instead of minimum distance (default false).', 'false'),
        ],
        outputs: [port('return', 'DistanceResult', 'Minimum distance result.')],
        template: 'evDistance({context}, {"side0" : {side0}, "side1" : {side1}, "extendSide0" : {extendSide0}, "extendSide1" : {extendSide1}, "maximum" : {maximum}})',
        tooltip: 'Maps to FeatureScript evDistance(context, arg) with Query sides (Modeling/evaluate).',
    },
    'evFaceTangentPlanes::': {
        utilityId: 'evFaceTangentPlanes',
        displayName: 'evFaceTangentPlanes',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to evaluate.'),
            port('parameters', 'array', 'Surface parameters (array of Vector).'),
            port('returnUndefinedOutsideFace', 'Boolean', 'Return undefined outside the face (default false).', 'false'),
        ],
        outputs: [port('return', 'array', 'Tangent planes at the parameters.')],
        template: 'evFaceTangentPlanes({context}, {"face" : {face}, "parameters" : {parameters}, "returnUndefinedOutsideFace" : {returnUndefinedOutsideFace}})',
        tooltip: 'Maps to FeatureScript evFaceTangentPlanes(context, arg) (Modeling/evaluate).',
    },
    // Wave 4g: curvature/tangent plurals and singulars (evaluate.fs shapes:
    // edge parameters are numbers 0..1, face parameters are Vector uv).
    'evEdgeCurvature::': {
        utilityId: 'evEdgeCurvature',
        displayName: 'evEdgeCurvature',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate.'),
            port('parameter', 'number', 'Point along the curve, 0..1.', '0.5'),
        ],
        outputs: [port('return', 'EdgeCurvatureResult', 'Curvature result at the parameter.')],
        template: 'evEdgeCurvature({context}, {"edge" : {edge}, "parameter" : {parameter}})',
        tooltip: 'Maps to FeatureScript evEdgeCurvature(context, arg) (Modeling/evaluate).',
    },
    'evEdgeCurvatures::': {
        utilityId: 'evEdgeCurvatures',
        displayName: 'evEdgeCurvatures',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate.'),
            port('parameters', 'array', 'Points along the curve (array of number).'),
        ],
        outputs: [port('return', 'array', 'Curvature results at the parameters.')],
        template: 'evEdgeCurvatures({context}, {"edge" : {edge}, "parameters" : {parameters}})',
        tooltip: 'Maps to FeatureScript evEdgeCurvatures(context, arg) (Modeling/evaluate).',
    },
    'evFaceCurvature::': {
        utilityId: 'evFaceCurvature',
        displayName: 'evFaceCurvature',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to evaluate.'),
            port('parameter', 'Vector', 'Surface parameter (u, v).'),
        ],
        outputs: [port('return', 'FaceCurvatureResult', 'Curvature result at the parameter.')],
        template: 'evFaceCurvature({context}, {"face" : {face}, "parameter" : {parameter}})',
        tooltip: 'Maps to FeatureScript evFaceCurvature(context, arg) (Modeling/evaluate).',
    },
    'evFaceCurvatures::': {
        utilityId: 'evFaceCurvatures',
        displayName: 'evFaceCurvatures',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to evaluate.'),
            port('parameters', 'array', 'Surface parameters (array of Vector).'),
        ],
        outputs: [port('return', 'array', 'Curvature results at the parameters.')],
        template: 'evFaceCurvatures({context}, {"face" : {face}, "parameters" : {parameters}})',
        tooltip: 'Maps to FeatureScript evFaceCurvatures(context, arg) (Modeling/evaluate).',
    },
    'evEdgeTangentLines::': {
        utilityId: 'evEdgeTangentLines',
        displayName: 'evEdgeTangentLines',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate.'),
            port('parameters', 'array', 'Points along the curve (array of number).'),
            port('arcLengthParameterization', 'Boolean', 'Parameter measures arc length (default true in std).', 'true'),
        ],
        outputs: [port('return', 'array', 'Tangent lines at the parameters.')],
        template: 'evEdgeTangentLines({context}, {"edge" : {edge}, "parameters" : {parameters}, "arcLengthParameterization" : {arcLengthParameterization}})',
        tooltip: 'Maps to FeatureScript evEdgeTangentLines(context, arg) (Modeling/evaluate).',
    },
    // Wave 4h: remaining simple-shape ev* reads (evaluate.fs preconditions).
    'evPlanarEdges::': {
        utilityId: 'evPlanarEdges',
        displayName: 'evPlanarEdges',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edges', 'Query', 'Planar edges query.'),
        ],
        outputs: [port('return', 'Plane', 'Plane containing the edges.')],
        template: 'evPlanarEdges({context}, {"edges" : {edges}})',
        tooltip: 'Maps to FeatureScript evPlanarEdges(context, arg) (Modeling/evaluate).',
    },
    'evFaceTangentPlaneAtEdge::': {
        utilityId: 'evFaceTangentPlaneAtEdge',
        displayName: 'evFaceTangentPlaneAtEdge',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate along.'),
            port('face', 'Query', 'Adjacent face for orientation.'),
            port('parameter', 'number', 'Point along the edge, 0..1.', '0.5'),
            port('arcLengthParameterization', 'Boolean', 'Parameter measures arc length (std default true).', 'true'),
            port('usingFaceOrientation', 'Boolean', 'Use face orientation (default false).', 'false'),
        ],
        outputs: [port('return', 'Plane', 'Tangent plane at the edge parameter.')],
        template: 'evFaceTangentPlaneAtEdge({context}, {"edge" : {edge}, "face" : {face}, "parameter" : {parameter}, "arcLengthParameterization" : {arcLengthParameterization}, "usingFaceOrientation" : {usingFaceOrientation}})',
        tooltip: 'Maps to FeatureScript evFaceTangentPlaneAtEdge(context, arg) (Modeling/evaluate).',
    },
    'evApproximateBSplineCurve::': {
        utilityId: 'evApproximateBSplineCurve',
        displayName: 'evApproximateBSplineCurve',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to approximate.'),
            port('forceCubic', 'Boolean', 'Force cubic (default false).', 'false'),
            port('forceNonRational', 'Boolean', 'Force non-rational (default false).', 'false'),
            port('tolerance', 'number', 'Approximation tolerance, 1e-8..1e-2.', '0.001'),
        ],
        outputs: [port('return', 'BSplineCurve', 'Approximating B-spline curve.')],
        template: 'evApproximateBSplineCurve({context}, {"edge" : {edge}, "forceCubic" : {forceCubic}, "forceNonRational" : {forceNonRational}, "tolerance" : {tolerance}})',
        tooltip: 'Maps to FeatureScript evApproximateBSplineCurve(context, arg) (Modeling/evaluate).',
    },
    'evApproximateBSplineSurface::': {
        utilityId: 'evApproximateBSplineSurface',
        displayName: 'evApproximateBSplineSurface',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to approximate.'),
            port('forceCubic', 'Boolean', 'Force cubic (default false).', 'false'),
            port('forceNonRational', 'Boolean', 'Force non-rational (default false).', 'false'),
            port('tolerance', 'number', 'Approximation tolerance, 1e-8..1e-4.', '0.0001'),
        ],
        outputs: [port('return', 'map', 'Approximating B-spline surface definition.')],
        template: 'evApproximateBSplineSurface({context}, {"face" : {face}, "forceCubic" : {forceCubic}, "forceNonRational" : {forceNonRational}, "tolerance" : {tolerance}})',
        tooltip: 'Maps to FeatureScript evApproximateBSplineSurface(context, arg) (Modeling/evaluate).',
    },
    // Wave 4i: raycast / at-edge / periodicity ev* reads (evaluate.fs shapes;
    // evFaceNormalAtEdge delegates to evFaceTangentPlaneAtEdge's arg shape).
    'evRaycast::': {
        utilityId: 'evRaycast',
        displayName: 'evRaycast',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities to cast against.'),
            port('ray', 'Line', 'Ray line (origin + direction).'),
            port('closest', 'Boolean', 'Only closest intersection (default false).', 'false'),
            port('includeIntersectionsBehind', 'Boolean', 'Include hits behind the origin (default false).', 'false'),
        ],
        outputs: [port('return', 'array', 'Intersection results.')],
        template: 'evRaycast({context}, {"entities" : {entities}, "ray" : {ray}, "closest" : {closest}, "includeIntersectionsBehind" : {includeIntersectionsBehind}})',
        tooltip: 'Maps to FeatureScript evRaycast(context, arg) (Modeling/evaluate).',
    },
    'evFaceTangentPlanesAtEdge::': {
        utilityId: 'evFaceTangentPlanesAtEdge',
        displayName: 'evFaceTangentPlanesAtEdge',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate along.'),
            port('face', 'Query', 'Adjacent face for orientation.'),
            port('parameters', 'array', 'Points along the edge (array of number).'),
            port('arcLengthParameterization', 'Boolean', 'Parameter measures arc length (std default true).', 'true'),
            port('usingFaceOrientation', 'Boolean', 'Use face orientation (default false).', 'false'),
        ],
        outputs: [port('return', 'array', 'Tangent planes at the edge parameters.')],
        template: 'evFaceTangentPlanesAtEdge({context}, {"edge" : {edge}, "face" : {face}, "parameters" : {parameters}, "arcLengthParameterization" : {arcLengthParameterization}, "usingFaceOrientation" : {usingFaceOrientation}})',
        tooltip: 'Maps to FeatureScript evFaceTangentPlanesAtEdge(context, arg) (Modeling/evaluate).',
    },
    'evFaceNormalAtEdge::': {
        utilityId: 'evFaceNormalAtEdge',
        displayName: 'evFaceNormalAtEdge',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate along.'),
            port('face', 'Query', 'Adjacent face for orientation.'),
            port('parameter', 'number', 'Point along the edge, 0..1.', '0.5'),
            port('arcLengthParameterization', 'Boolean', 'Parameter measures arc length (std default true).', 'true'),
            port('usingFaceOrientation', 'Boolean', 'Use face orientation (default false).', 'false'),
        ],
        outputs: [port('return', 'Vector', 'Face normal at the edge parameter.')],
        template: 'evFaceNormalAtEdge({context}, {"edge" : {edge}, "face" : {face}, "parameter" : {parameter}, "arcLengthParameterization" : {arcLengthParameterization}, "usingFaceOrientation" : {usingFaceOrientation}})',
        tooltip: 'Maps to FeatureScript evFaceNormalAtEdge(context, arg) (Modeling/evaluate).',
    },
    'evFacePeriodicity::': {
        utilityId: 'evFacePeriodicity',
        displayName: 'evFacePeriodicity',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to inspect.'),
            port('trimmed', 'Boolean', 'Consider only the trimmed face (default false).', 'false'),
        ],
        outputs: [port('return', 'array', 'Periodicity result.')],
        template: 'evFacePeriodicity({context}, {"face" : {face}, "trimmed" : {trimmed}})',
        tooltip: 'Maps to FeatureScript evFacePeriodicity(context, arg) (Modeling/evaluate).',
    },
    // Wave 4j: collision/deviation/mesh ev* reads (evaluate.fs shapes).
    // evTolerances/evMaxTolerance stay hidden: their precondition blocks
    // interleave in the source and ownership is unverified.
    'evCollision::': {
        utilityId: 'evCollision',
        displayName: 'evCollision',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('targets', 'Query', 'Target entities.'),
            port('tools', 'Query', 'Tool entities.'),
            port('passOwners', 'Boolean', 'Pass owner bodies (default false).', 'false'),
        ],
        outputs: [port('return', 'array', 'Collisions found.')],
        template: 'evCollision({context}, {"targets" : {targets}, "tools" : {tools}, "passOwners" : {passOwners}})',
        tooltip: 'Maps to FeatureScript evCollision(context, arg) (Modeling/evaluate).',
    },
    'evMaxPathDeviation::': {
        utilityId: 'evMaxPathDeviation',
        displayName: 'evMaxPathDeviation',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('side1', 'Query', 'First side (query form).'),
            port('side2', 'Query', 'Second side (query form).'),
            port('showDeviation', 'Boolean', 'Show the deviation (default false).', 'false'),
        ],
        outputs: [port('return', 'map', 'Maximum path deviation result.')],
        template: 'evMaxPathDeviation({context}, {"side1" : {side1}, "side2" : {side2}, "showDeviation" : {showDeviation}})',
        tooltip: 'Maps to FeatureScript evMaxPathDeviation(context, arg) (Modeling/evaluate).',
    },
    'evMeshPoints::': {
        utilityId: 'evMeshPoints',
        displayName: 'evMeshPoints',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('meshes', 'Query', 'Mesh faces and bodies to evaluate.'),
        ],
        outputs: [port('return', 'array', 'Mesh points.')],
        template: 'evMeshPoints({context}, {"meshes" : {meshes}})',
        tooltip: 'Maps to FeatureScript evMeshPoints(context, arg) (Modeling/evaluate).',
    },
    'evPointsDeviation::': {
        utilityId: 'evPointsDeviation',
        displayName: 'evPointsDeviation',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('points', 'array', 'Points to measure from (array of Vector).'),
            port('topologies', 'Query', 'Topology to measure deviation to.'),
            port('allDeviations', 'Boolean', 'Return every deviation (default false).', 'false'),
            port('showDeviation', 'Boolean', 'Show deviations (default false).', 'false'),
            port('limit', 'ValueWithUnits', 'Ignore deviations below this limit.', '0 * millimeter'),
        ],
        outputs: [port('return', 'array', 'Deviations from the points.')],
        template: 'evPointsDeviation({context}, {"points" : {points}, "topologies" : {topologies}, "allDeviations" : {allDeviations}, "showDeviation" : {showDeviation}, "limit" : {limit}})',
        tooltip: 'Maps to FeatureScript evPointsDeviation(context, arg) (Modeling/evaluate).',
    },
    // Wave 4k: curvature-derivative ev* reads (evaluate.fs preconditions).
    'evEdgeCurvatureDerivative::': {
        utilityId: 'evEdgeCurvatureDerivative',
        displayName: 'evEdgeCurvatureDerivative',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('edge', 'Query', 'Edge to evaluate.'),
            port('parameter', 'number', 'Point along the curve, 0..1.', '0.5'),
            port('arcLengthParameterization', 'Boolean', 'Parameter measures arc length (std default true).', 'true'),
        ],
        outputs: [port('return', 'Vector', 'Curvature derivative at the parameter.')],
        template: 'evEdgeCurvatureDerivative({context}, {"edge" : {edge}, "parameter" : {parameter}, "arcLengthParameterization" : {arcLengthParameterization}})',
        tooltip: 'Maps to FeatureScript evEdgeCurvatureDerivative(context, arg) (Modeling/evaluate).',
    },
    'evFaceCurvatureDerivative::': {
        utilityId: 'evFaceCurvatureDerivative',
        displayName: 'evFaceCurvatureDerivative',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('face', 'Query', 'Face to evaluate.'),
            port('parameter', 'Vector', 'Surface parameter (u, v).'),
            port('direction', 'Vector', '3D tangent-space direction.'),
        ],
        outputs: [port('return', 'MatrixWithUnits', 'Curvature derivative matrix.')],
        template: 'evFaceCurvatureDerivative({context}, {"face" : {face}, "parameter" : {parameter}, "direction" : {direction}})',
        tooltip: 'Maps to FeatureScript evFaceCurvatureDerivative(context, arg) (Modeling/evaluate).',
    },
    // Wave 4l: tolerance ev* reads (synthetic entries; see
    // evToleranceEntries). Templates used when the node is constructed.
    'evTolerances::': {
        utilityId: 'evTolerances',
        displayName: 'evTolerances',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Vertices or edges to check tolerances for.'),
        ],
        outputs: [port('return', 'map', 'Map of entity query to tolerance.')],
        template: 'evTolerances({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript evTolerances(context, arg) (Modeling/evaluate).',
    },
    'evMaxTolerance::': {
        utilityId: 'evMaxTolerance',
        displayName: 'evMaxTolerance',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Vertices or edges to check tolerances for.'),
        ],
        outputs: [port('return', 'map', 'Map with entity and tolerance of the worst offender.')],
        template: 'evMaxTolerance({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript evMaxTolerance(context, arg) (Modeling/evaluate).',
    },
    // evOffsetDetection (evaluate.fs:1389): precondition bodies is Query,
    // offsetTolerance undefined-or-length. Returns OffsetGroup[] (side0/side1
    // transient queries + offsetLow/High) — opaque map elements, array out.
    'evOffsetDetection::': {
        utilityId: 'evOffsetDetection',
        displayName: 'evOffsetDetection',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('bodies', 'Query', 'Bodies to detect offsets between.'),
            port('offsetTolerance', 'ValueWithUnits', 'Offset tolerance (optional; FS default treats undefined as no tolerance).', '0 * millimeter'),
        ],
        outputs: [port('return', 'array', 'Offset groups (side0/side1 queries + low/high offsets).')],
        template: 'evOffsetDetection({context}, {"bodies" : {bodies}, "offsetTolerance" : {offsetTolerance}})',
        tooltip: 'Maps to FeatureScript evOffsetDetection(context, definition) (Modeling/evaluate).',
    },
    // Attribute/variable family (owner 2026-12-15): setAttribute was
    // classified statement but unnodeable (definition is map, no id arg),
    // so naming/tagging entities was impossible from the palette. Std
    // signatures pinned from attributes.fs / context.fs / query.fs;
    // statement forms go through UtilityStatementNode includeId:false
    // (setAttribute) / positionalArgs (setVariable) defs in the factory.
    'setAttribute::': {
        utilityId: 'setAttribute',
        displayName: 'setAttribute',
        kind: 'statement',
        inputs: [
            port('entities', 'Query', 'Entities to attach the attribute to.', 'qNothing()', 'Query'),
            port('name', 'String', 'Attribute name.', '""', 'string'),
            port('attribute', 'Unknown', 'Attribute value (any type; wire any output or set a literal).', '{}'),
        ],
        outputs: [port('context', 'Context', 'The context after the operation.')],
        tooltip: 'Maps to FeatureScript setAttribute(context, { entities, name, attribute }) (Modeling/attributes).',
    },
    'setVariable::': {
        utilityId: 'setVariable',
        displayName: 'setVariable',
        kind: 'statement',
        inputs: [
            port('name', 'String', 'Variable name.', '""', 'string'),
            port('value', 'Unknown', 'Variable value (any type; wire any output or set a literal).', '{}'),
            port('description', 'String', 'Variable description.', '""', 'string'),
        ],
        outputs: [port('context', 'Context', 'The context after the operation.')],
        tooltip: 'Maps to FeatureScript setVariable(context, name, value, description) (Modeling/context).',
    },
    'getAttribute::': {
        utilityId: 'getAttribute',
        displayName: 'getAttribute',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entity', 'Query', 'Entity to read the attribute from (first match wins).', 'qNothing()', 'Query'),
            port('name', 'String', 'Attribute name.', '""', 'string'),
        ],
        outputs: [port('return', 'Unknown', 'Attribute value, or undefined when unset.')],
        template: 'getAttribute({context}, {"entity" : {entity}, "name" : {name}})',
        tooltip: 'Maps to FeatureScript getAttribute(context, { entity, name }) (Modeling/attributes).',
    },
    'getAttributes::': {
        utilityId: 'getAttributes',
        displayName: 'getAttributes',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Entities to read attributes from.', 'qNothing()', 'Query'),
        ],
        outputs: [port('return', 'array', 'All unique attribute values on the entities.')],
        template: 'getAttributes({context}, {"entities" : {entities}})',
        tooltip: 'Maps to FeatureScript getAttributes(context, { entities }) (Modeling/attributes).',
    },
    'getAllAttributes::': {
        utilityId: 'getAllAttributes',
        displayName: 'getAllAttributes',
        kind: 'value',
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entity', 'Query', 'Entity whose named attributes to read.', 'qNothing()', 'Query'),
        ],
        outputs: [port('return', 'map', 'Map of attribute name to value.')],
        template: 'getAllAttributes({context}, {"entity" : {entity}})',
        tooltip: 'Maps to FeatureScript getAllAttributes(context, { entity }) (Modeling/attributes).',
    },
    'qHasAttributeWithValueMatching::': {
        utilityId: 'qHasAttributeWithValueMatching',
        displayName: 'qHasAttributeWithValueMatching',
        kind: 'value',
        inputs: [
            port('name', 'String', 'Attribute name to match.', '""', 'string'),
            port('attributePattern', 'map', 'Map pattern the attribute value must match.', '{}', 'map'),
        ],
        outputs: [port('return', 'Query', 'Query filter matching the attribute pattern.', undefined, 'Query')],
        template: 'qHasAttributeWithValueMatching({name}, {attributePattern})',
        tooltip: 'Maps to FeatureScript qHasAttributeWithValueMatching(name, attributePattern) filter (Modeling/query).',
    },
    'qOwnedByBody::': {
        utilityId: 'qOwnedByBody',
        displayName: 'qOwnedByBody',
        kind: 'value',
        inputs: [
            port('body', 'Query', 'Body query (usually qCreatedBy(featureId, EntityType.BODY)).', undefined, 'Query'),
            port('entityType', 'Enum', 'Entity type to query.', 'EntityType.BODY', 'EntityType'),
        ],
        outputs: [port('return', 'Query', 'Entities owned by the body.', undefined, 'Query')],
        tooltip: 'Maps to FeatureScript qOwnedByBody(body, entityType) (Modeling/query).',
    },
};

/**
 * The "Instance on points" node. There is no geometry-nodes instancing in
 * FeatureScript: this node copies one body to every transform in an array
 * via opPattern (the opPattern/applyPattern pair). `instanceNames` must
 * have one entry per transform; `addInstance`/`Utilities/instantiator` is
 * not a substitute (it instantiates a whole part studio, not local bodies).
 */
export const INSTANCE_ON_POINTS: UtilityOverride = {
    utilityId: 'instanceOnPoints',
    displayName: 'Instance on points',
    kind: 'statement',
    inputs: [
        port('body', 'QueryList', 'Bodies to copy at each transform.', 'qNothing()', 'Query'),
        port('transforms', 'array', 'One Transform per copy; length = copy count.', '[identityTransform()]', 'array'),
        port('instanceNames', 'array', 'One distinct non-empty name per transform (must match transforms length).', '["instance0"]', 'array'),
    ],
    outputs: [port('context', 'Context', 'The context after patterning.')],
    tooltip:
        'Instance on points — NOT a Blender geometry-nodes analogue: FeatureScript has no instancing concept. ' +
        'Implemented via opPattern(context, id, { entities, transforms, instanceNames }) ' +
        '(Modeling/geomOperations); applyPattern is the split-out form.',
};

export const TRANSFORM_ARRAY: UtilityOverride = {
    utilityId: 'transformArray',
    displayName: 'Transform array',
    kind: 'value',
    inputs: [
        port('item0', 'Transform', 'First transform (identity when unconnected).', 'identityTransform()'),
        port('item1', 'Transform', 'Second transform (identity when unconnected).', 'identityTransform()'),
    ],
    outputs: [port('return', 'array', 'Array of the connected transforms.', undefined, 'array')],
    template: '[{item0}, {item1}]',
    tooltip: 'Builds an array of Transforms for opPattern — a FeatureScript array literal, not a library function.',
};

export const UTILITY_BY_ID: Readonly<Record<string, UtilityOverride>> = Object.fromEntries([
    ...Object.values(UTILITY_OVERRIDES),
    INSTANCE_ON_POINTS,
    TRANSFORM_ARRAY,
].map((o) => [o.utilityId, o]));

/** Synthetic catalog entry for `INSTANCE_ON_POINTS` (no scraped entry exists). */
/** Palette entry for the grey Auto Input node (top-level feature analogue of the group boundary placeholders). */
export function autoInputEntry(): CatalogEntry {
    return {
        key: 'autoInput::utility',
        name: 'Auto Input',
        category: 'Utility',
        file: 'autoInput',
        descriptor: 'utility',
        signature: 'feature parameter (bind by dragging a connection onto the node)',
        description:
            'Grey stand-in for a feature input: drag a connection onto this node and it becomes a ' +
            'parameter on the Define Feature node, typed from that connection. Wire its output onward.',
        kind: 'value',
        nodeable: true,
        utilityId: 'autoInput',
        inputs: [],
        outputs: [port('out', 'Unknown', 'The bound feature parameter value.')],
    };
}

export function instanceOnPointsEntry(): CatalogEntry {
    return {
        key: 'instanceOnPoints::utility',
        name: 'instanceOnPoints',
        category: 'Utility',
        file: 'instanceOnPoints',
        descriptor: 'utility',
        signature: 'opPattern(context, id, { entities, transforms, instanceNames })',
        description: INSTANCE_ON_POINTS.tooltip,
        kind: 'statement',
        nodeable: true,
        utilityId: 'instanceOnPoints',
        inputs: INSTANCE_ON_POINTS.inputs.map((p) => ({ ...p })),
        outputs: INSTANCE_ON_POINTS.outputs.map((p) => ({ ...p })),
    };
}

// Wave 4l: evTolerances/evMaxTolerance have NO scraped library entry
// (evMaxTolerance is @internal; evTolerances has no returns clause), so
// they are registered synthetically like instanceOnPoints. Arg shape
// ({"entities": query}) and return maps verified live via the
// featurescript eval endpoint 2026-12-15. An optional "accuracy" key is
// tolerated by the native side but its type is unverified — not modelled.
export function evToleranceEntries(): CatalogEntry[] {
    const mk = (name: string, outDesc: string): CatalogEntry => ({
        key: `${name}::utility`,
        name,
        category: 'Utility',
        file: name,
        descriptor: 'utility',
        signature: `${name}(context, arg)`,
        description: `Maps to FeatureScript ${name}(context, arg) (Modeling/evaluate).`,
        kind: 'value',
        nodeable: true,
        utilityId: name,
        inputs: [
            port('context', 'Context', 'Feature context (wire a context output).'),
            port('entities', 'Query', 'Vertices or edges to check tolerances for.'),
        ],
        outputs: [port('return', 'map', outDesc)],
    });
    return [
        mk('evTolerances', 'Map of entity query to tolerance.'),
        mk('evMaxTolerance', 'Map with entity and tolerance of the worst offender.'),
        // Wave 4m: evOffsetDetection has no scraped catalog entry either;
        // synthetic entry (template from the UTILITY_OVERRIDES entry above).
        // NOTE: factory name kept for import stability.
        {
            key: 'evOffsetDetection::utility',
            name: 'evOffsetDetection',
            category: 'Utility',
            file: 'evOffsetDetection',
            descriptor: 'utility',
            signature: 'evOffsetDetection(context, definition)',
            description: 'Maps to FeatureScript evOffsetDetection(context, definition) (Modeling/evaluate).',
            kind: 'value',
            nodeable: true,
            utilityId: 'evOffsetDetection',
            inputs: [
                port('context', 'Context', 'Feature context (wire a context output).'),
                port('bodies', 'Query', 'Bodies to detect offsets between.'),
                port('offsetTolerance', 'ValueWithUnits', 'Offset tolerance (optional; FS default treats undefined as no tolerance).', '0 * millimeter'),
            ],
            outputs: [port('return', 'array', 'Offset groups (side0/side1 queries + low/high offsets).')],
        },
    ];
}
