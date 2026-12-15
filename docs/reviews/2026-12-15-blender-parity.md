# Blender Geometry Nodes parity — gap analysis (2026-12-15)

Ground truth: existing `bn*` library in
`src/app/onshape/catalog/utility-overrides.ts` (helpers emitted inline by
`src/app/rete/catalog-node-factory.ts` STATEMENT_DEFS / FunctionNode
`inlineHelpers`; there is no `inline-helpers.ts` in this tree) and the
Onshape std library sources cited as `file:line` below. "Shipped" means a
nodeable catalog entry exists today; std features reachable through the
generic catalog (extrude, fillet, chamfer, sweep, pattern features, the
curated `ev*`/`q*` reads) count as shipped-by-analogue where noted.

## Bugs found

1. **FIXED — `bnScaleElements` passed the wrong opTransform definition key.**
   The helper emitted `opTransform(..., {"entities" : ..., "transform" : ...})`,
   but std `opTransform` takes `bodies` (feature.fs `transformResultIfNecessary`
   call, primitives.fs ellipsoid result transform; scraped library entry
   `opTransform` parameter `bodies`). The node would fail against a live
   kernel while every unit test stayed green (tests asserted the definition
   map at the call site, not the helper body). Fixed to `"bodies"` at
   `src/app/rete/catalog-node-factory.ts:161`, pinned by a regression test in
   `wave5-bn-parity.test.ts`. The three new transform helpers use `bodies`
   from the start.
2. No other product bugs found: full unit suite green at baseline
   (108 files / 1067 tests) and `pnpm run qa:default-graph` PASS.

## SHIPPED (bn* exists, or direct std analogue is nodeable)

| Blender GN | This repo | Std basis |
|---|---|---|
| Join Geometry | `bnJoinGeometry` (statement) | `opBoolean` (boolean.fs:214), union default |
| Delete Geometry | `bnDeleteGeometry` (statement) | `opDeleteBodies` (deleteBodies.fs:62) |
| Transform Geometry | **NEW `bnTransformElements`** | `opTransform` + Transform port (transform.fs:53) |
| Rotate Instances/Elements | **NEW `bnRotateElements`** | `rotationMatrix3d(axis, angle)` (vector.fs:395) inside `transform(linear, translation)` + `opTransform` |
| Translate Instances/Elements | **NEW `bnTranslateElements`** | `transform(translation)` (transform.fs:66) + `opTransform` |
| Scale Elements | `bnScaleElements` (bug-fixed above) | `scaleUniformly` (transform.fs:134) + `opTransform` |
| Bound Box | **NEW `bnBoundBox`** (+ pre-existing curated `evBox3d`) | `evBox3d(context, {"topology"})` (evaluate.fs:195; `box3d(minCorner, maxCorner)` :204) |
| Instance on Points | `instanceOnPoints` (Utility) | `opPattern {entities, transforms, instanceNames}` — copy-per-transform, not live instances |
| Set Position (uniform) | `bnTranslateElements` for whole entities | `opTransform`; per-point fields are NOT-APPLICABLE below |
| Points (creation) | `bnSkPoint` + `bnSketchPoints` sketch chain | `skPoint` (sketch.fs) + `qCreatedBy` (query.fs:891) |
| Curve creation / profiles | `bnSkLineSegment`, `bnSkArc`, `bnSkEllipse`, `bnSkEllipticalArc`, `bnSkRectangle`, `bnSkPolyline`, `bnSkRegularPolygon`, `bnSkCircle`, `bnSkSolve`, `bnSketchRegion`, `bnNewSketch` | sketch.fs builders + `qSketchRegion` (query.fs:1790) |
| Curve to Mesh | std catalogue: `extrude`, `sweep`, `loft`, `revolve` (nodeable statements) | — |
| Fill Caps / Delete (faces) | std `deleteFace` feature is catalogued; extrude caps are automatic | deleteFace.fs:34 (`opDeleteFace`, healType) |
| Ray Cast | curated `evRaycast` value node | `evRaycast` (evaluate.fs:462) |
| Probe Nearest / Pair with Closest (distance only) | curated `evDistance` | `evDistance` (evaluate.fs:410) |
| Math / Vector Math / Map Range / Mix | `bn*` scalars (`bnPow`, `bnLerp`, `bnFract`, `bnSign`, `bnModFloor/Trunc`, `bnWrap`, `bnPingPong`, `bnSnap`, `bnSmoothStep`, `bnSmootherStep`, `bnSmoothMin/Max`, `bnMapRange`, `bnHashValue`) and vectors (`bnVectorLength`, `bnLerpVector`, `bnVectorReflect`, `bnFaceForward`, `bnVectorRefract`, `bnTransformPoint/Direction`, `bnAxisAngleToTransform`, `bnRotateVector`) | pure-FS arithmetic |
| Switch (value select) | Math-expression / ternary nodes cover value switching | FS ternary |

## IMPLEMENTABLE NOW (pure composition of std calls) — implemented in this wave

| Helper | Composition | Verified std shape |
|---|---|---|
| `bnTransformElements` | `opTransform(context, id, {"bodies": entities, "transform": t})` | transform.fs:53 `transform(linear, translation)`; `bodies` key per feature.fs `transformResultIfNecessary` |
| `bnRotateElements` | `transform(rotationMatrix3d(axis, angle), vector(0,0,0))` + `opTransform` | vector.fs:395 `rotationMatrix3d(axis is Vector, angle is ValueWithUnits)` |
| `bnTranslateElements` | `transform(translation)` + `opTransform` | transform.fs:66 `transform(translation is Vector)` |
| `bnBoundBox` | `evBox3d(context, {"topology": topology})` | evaluate.fs:195 precondition `arg.topology is Query` |

Remaining implementable candidates, honestly assessed but **not** done here
(each is a thin wrapper like the above; they were not in the top 4 because
they duplicate an already-nodeable curated read):

- `bnRayCast` → `evRaycast` (evaluate.fs:462) — already shipped as `evRaycast`.
- `bnProbeNearest` → `evDistance` (evaluate.fs:410) — already shipped as `evDistance`;
  returns a `DistanceResult`, not a paired selection (see BLOCKED for pairing).
- `bnDeleteFaces` → `opDeleteFace` with `DeleteFaceType` (deleteFace.fs:34) —
  statement over `deleteFaces` Query + `healType` Enum; composable, follow-up.
  SHIPPED 2026-12-15: curated statement + generated helper translating
  healType to capVoid/leaveOpen (opDeleteFace's definition has no healType).

## BLOCKED (needs a std shape we cannot emit — greyed out in palette)

These are now `BN_BLOCKED` entries (disabled with reason) in
utility-overrides.ts, added/refreshed this wave:

| GN node | Why blocked | Grey-out |
|---|---|---|
| Convex Hull, Delaunay 2D/3D, Voronoi Texture | No hull/Delaunay/Voronoi operation in std (primitives.fs/sketch.fs grepped; only `evEdgeConvexity` classification, evaluate.fs:486). Not composable from op calls. | `bnConvexHull` |
| Sort Elements, Shuffle Elements | `evaluateQuery` (query.fs:2191) returns transient entities, but no `q*` constructor rebuilds an ordered Query from an entity array — a sorted Query port value cannot be expressed. FS `sort()` (routingCurve.fs:587) sorts plain arrays only. | `bnSortElements`, `bnShuffleElements` |
| Points to Vertices | No Query-from-position constructor in query.fs; `evVertexPoint` (evaluate.fs:1313) only reads existing vertices. Sketch points via `bnSkPoint` are the shipped analogue. | `bnPointsToVertices` |
| Merge by Distance | No weld/merge-vertices std operation; kernel merging happens inside boolean/extrude only. | `bnMergeByDistance` |
| Distribute Points on Faces | No face-sampling operation; `evFaceTangentPlanes` (evaluate.fs:1020) evaluates caller-supplied parameters only. | `bnDistributePointsOnFaces` |
| Resample Curve / Subdivide Curve / Reverse Curve / Trim Curve | Pre-existing grey-outs: no std resample/subdivide/reverse/trim operation. | (pre-existing `BN_BLOCKED`) |
| Pair with Closest (selection pairing) | `evDistance` gives a distance result, but std has no "select nearest entity from set" Query constructor to pair selections. | not greyed (no bn name promised) |
| Points to Edges/Faces/Volume, Curve to Mesh (as GN mesh ops) | FS has no mesh-construction-from-points op; the analogues are sketch+extrude/sweep/loft over profiles. | — (see NOT-APPLICABLE) |

## NOT-APPLICABLE (Blender-only concepts; FS has no analogue)

- **Fields / lazy per-element evaluation** (Random Value, Noise Texture,
  field-driven Set Position): FeatureScript evaluates whole features;
  there are no per-point fields. `bnHashValue` covers scalar hashing only.
- **Instances as first-class geometry + Realize Instances**: FS has no
  instance type; `instanceOnPoints` copies bodies via `opPattern` at
  codegen time. There is nothing to "realize".
- **Curves as first-class GN geometry / curve handles**: curves exist only
  as sketch entities or edges; there is no curve-Point cloud type to
  resample, trim or fill.
- **Mesh topology editing** (subdivide mesh, delete faces by domain,
  merge by distance at the vertex level): the kernel works on B-rep
  bodies/edges/faces via Queries, not indexable mesh graphs.
- **Simulation / external-attribute stores**: no equivalent in a
  parametric feature script.

## Example graph added

`qa/fixtures/bracket-graph.json` (26 nodes / 30 connections) +
`src/app/rete/__tests__/bracket-graph.test.ts`: MountingBracket — base
plate sketch (rectangle + 4 hole circles) extruded 6 mm, triangular gusset
sketch extruded 4 mm, fillet (r2) over the base plate's edges via
`qCreatedBy(EDGE)`. Deliberate simplification: the 4 holes are sketch
circles in the plate profile, not a `linearPattern` — no existing node
patterns sketch geometry, and the fixture must only use shipped node kinds.
