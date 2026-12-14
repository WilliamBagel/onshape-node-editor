# Plan: Blender parity library (Geometry Nodes + Shader math) for the node editor

Status: planned 2026-12-12 (owner-requested). Research inventory produced the
same day (78 Blender nodes mapped). This document is the implementation plan;
no code in this plan is implemented yet (verified 2026-12-13: no `bn*`
wrappers exist in the tree).

Separate track shipped meanwhile (not this plan): Blender-style graph UX —
magic-number literals for Vector3/number/quantity ports, feature-parameter
types restricted to what FeatureScript allows, typed define-feature sockets,
Enter-to-commit panel fields, drag-to-empty-canvas node creation with
auto-connect, and drag-onto-Define auto-parameterization (deploys
`02c358c`/`243f8d0`, 2026-12-12/13). The library waves below remain unbuilt;
natural first step is Wave 1's units-policy decision (Risk 1).

## Goal

Give the node editor the same math and geometry operations as Blender's
Geometry Nodes and Shader Editor, so familiar Blender graphs translate. Scope
is math + geometry operations only (owner decision). Shader-specific visual
shading nodes (Principled BSDF, texture nodes, lights, etc.) are out of scope.

## Sources (fetched 2026-12-12, disclosed)

- Blender 4.5 Manual, Geometry Nodes + Shader node pages, fetched by curl from
  docs.blender.org/manual/en/4.5/... (92 pages; paths discovered from the
  manual's own links after guessed latest/4.2.x URLs 404'd).
- Onshape standard library mirror: the `without-versions` branch of
  github.com/javawizard/onshape-std-library-mirror (per-file .fs sources:
  math.fs, vector.fs, transform.fs, query.fs, evaluate.fs, sketch.fs,
  revolve.fs, loft.fs, sweep.fs, shell.fs, fillet.fs, chamfer.fs, ...).
  Note: that repo has no `extrusion.fs` (404 body) — extrude signatures come
  from the vendored scrape below.
- Vendored scrape in-repo: src/app/onshape/featurescript-library-organized.json
  (1,189 deduped entries). Root spot-checks 2026-12-12 confirmed the load-
  bearing claims: `pow`, `lerp`, `fract`, `smoothstep` are absent from std,
  while `opTransform`, `opExtrude`, `opBoolean`, `opDeleteBodies`,
  `opMoveFace`, `qCreatedBy`, `evBox3d`, `cross`, `normalize` exist.

## Inventory verdicts (78 Blender nodes)

- A — FeatureScript std direct (13): editor node/curation only, no new FS code.
  E.g. Boolean Math (FS &&/||/!), Clamp, Float→Integer casts, Switch,
  opTransform/opExtrude/opSweep/opBoolean statements, evBox3d reads.
- B — thin wrapper in our custom FS library (40): most of scalar/vector math.
  Std lacks pow, mod variants, sign, fract, lerp, smoothstep, wrap, snap,
  ping-pong, smooth-min/max, hash, vector reflect/refract/face-forward,
  several rotation/matrix conversions. Wrappers are small pure functions.
- C — no Onshape B-rep kernel equivalent (15): per-element field operations,
  point clouds, instances, named attributes, Flip Faces / Convex Hull
  (absence re-check pending, see Risks). Palette should grey these out with
  the reason shown, never silently drop them.
- D — shader-only, skip (10): shading/texture/light nodes. Out of scope by
  owner decision.

## The core concept gap: fields and domains

Blender Geometry Nodes is field-based: nodes evaluate per element, per domain
(Point/Edge/Face/Corner/Spline/Instance), and mutate geometry element-wise.
Named attributes persist those fields on the geometry.

FeatureScript has no fields, domains, per-element attributes, point clouds,
or instances. The equivalents in this editor:

1. Blender Selection field → a Query chain (qCreatedBy, qOwnedByBody,
   qEntityFilter, qAdjacent, qUnion/qIntersection/qSubtraction, ...),
   built with the existing query nodes. Auto-IDs (#101) make operation
   results queryable by construction.
2. Blender field input that is not a query → an ordinary editor variable /
   array computed by math nodes, consumed by whole-entity ops in a loop
   (FS `for` over `evaluateQuery` results issuing the op per entity).
3. Named attributes → plain FS variables/maps threaded through the graph.
4. Point/Corner/Instance domains and per-element displacement/duplication
   have no representation. Those nodes are C-verdict: hidden/greyed with an
   explanation, or approximated at body/face granularity only.

## Library design

Two phases, matching how the generator/upload already works (one generated
studio, `import(path, version)` lines collected from node dependencies):

- Phase 0 (inline): generator emits helper functions into the same generated
  studio, deduped by a marker/name set. Zero upload changes.
- Phase 1 (published): a user-owned library Feature Studio (working title
  `blender-parity`) holds the real library; generated studios import it via
  the existing dependencies mechanism. FS has no namespaces — imported names
  are global, so every function is prefixed `bn` (Blender node) to avoid std
  collisions. Geometry wrappers must be exported and take the std shape
  `(context, id, definition map)`.

Editor side needs no new machinery: value nodes join the curated catalog
overrides (the vector/cross/normalize pattern); statement nodes widen the
existing UtilityStatementDef union beyond opTransform/opPattern.

Key wrapper signatures (sketches; exact std types confirmed per wave):

```featurescript
// scalars
export function bnLerp(a, b, t is number)
export function bnSmoothStep(edge0, edge1, x)
export function bnSmootherStep(edge0, edge1, x)
export function bnFract(x is number)
export function bnSign(x is number)
export function bnModTrunc(a is number, b is number)   // sign of a
export function bnModFloor(a is number, b is number)   // positive remainder
export function bnWrap(x, min, max)
export function bnPingPong(x, scale)
export function bnSnap(x, increment)
export function bnPow(base is number, exponent is number)
export function bnSmoothMin(a, b, k) / bnSmoothMax(a, b, k)
export function bnMapRange(x, fromMin, fromMax, toMin, toMax, interp is string, steps is number, clampIt is boolean)
export function bnHashValue(value, seed is number) returns number

// vectors / rotations / matrices (Vector, Matrix, Transform are std types)
export function bnVectorLength(v is Vector)
export function bnVectorDistance(a is Vector, b is Vector)
export function bnVectorReflect(i is Vector, n is Vector) returns Vector
export function bnVectorRefract(i is Vector, n is Vector, ior is number) returns Vector
export function bnVectorFaceForward(a is Vector, b is Vector, n is Vector) returns Vector
export function bnLerpVector(a is Vector, b is Vector, t is Vector) returns Vector
export function bnTransformPoint(v is Vector, t is Transform) returns Vector
export function bnTransformDirection(v is Vector, t is Transform) returns Vector
export function bnRotateVector(v is Vector, axis is Vector, angle is ValueWithUnits, center is Vector) returns Vector
export function bnAxisAngleToTransform(axis is Vector, angle is ValueWithUnits) returns Transform
export function bnEulerToTransform(euler is Vector) returns Transform
export function bnTransformToEuler(t is Transform) returns Vector
export function bnQuaternionToTransform(q is Vector) returns Transform
export function bnTransformToQuaternion(t is Transform) returns Vector
export function bnAxesToTransform(xAxis, yAxis, zAxis is Vector) returns Transform
export function bnCombineTransform(translation is Vector, rotation is Transform, scale is Vector) returns Transform
export function bnSeparateTransform(t is Transform) returns map

// geometry statement wrappers (context, id, definition map)
export function bnJoinGeometry(context is Context, id is Id, definition is map)
export function bnDeleteGeometry(context is Context, id is Id, definition is map)
export function bnScaleElements(context is Context, id is Id, definition is map)
```

## Implementation waves (each gated by generated-source tests)

Existing test style: generated-source tests assert the emitted FeatureScript
string and stubbed upload (L2). A wave is done only when its probe graphs
generate the expected calls and the stubbed upload accepts the contents.

- Wave 1 — scalar/vector math (B value nodes + all A value nodes): Phase-0
  inline helpers, catalog overrides. Probes: Math pow/mod-wrap/smooth-min,
  VectorMath reflect/refract/length, MapRange smoothstep, Euler<->Quaternion
  round-trip. Units policy decided first (see Risks).
- Wave 2 — geometry statement ops (A geometry nodes + bnJoinGeometry,
  bnDeleteGeometry, bnScaleElements): widen UtilityStatementDef, register
  defs. Probes: Transform/Extrude/Boolean/Delete graphs emit std op calls
  with correct definition-map keys; upload-stub round-trip byte-exact.
  Scoping (2026-12-13, root-verified against the catalog): std geometry ops
  are ALREADY palette-placeable as CustomFeatureNodes from scraped specs
  (extrude, booleanBodies, deleteBodies/deleteFace, fillet, chamfer, shell,
  bodyDraft/draft, hole, thicken, moveFace, offsetSurface), so Wave 2 is
  Blender-name curation + statement-def widening, not new FS ops.
  `UtilityStatementDef.fsFunction` is a closed union
  (`"opTransform" | "opPattern"`) emitting one
  `opFn(context, id, { mapKey: value })` line — widen to `string` plus an
  optional Phase-0 statement `helper`. bnJoinGeometry = statement def over
  the std boolean op (union mode; std fn name + definition keys to pin from
  boolean.fs/featurespecs at implementation). bnDeleteGeometry = statement
  def over the std delete op (deleteBodies spec params pin the map).
  bnScaleElements has NO std op (specs grep: no scale op) — it is a composed
  Phase-0 helper feature fn wrapping opTransform with a scaleUniformly
  transform; UtilityStatementNode must surface inlineHelpers like
  FunctionNode does. Probes unchanged: Transform/Extrude/Boolean/Delete/
  Scale graphs emit correct definition-map keys; upload-stub byte-exact.
- Wave 3 — curve/mesh sketch ops: Resample/Subdivide/Reverse/Trim on sketch
  splines; Curve-to-Mesh via opSweep with profile+path queries and caps.
  sketch.fs signatures must be read from the mirror before estimating.
  Scoping (2026-12-13, std sources fetched live: sketch.fs, editCurve.fs,
  splineUtils.fs): NO std resample/subdivide/reverse/trim curve ops exist.
  sketch.fs is a mutating Sketch builder API (skPoint/skLineSegment/
  skSpline/... on a Sketch value from newSketch/newSketchOnPlane).
  editCurve is a monolithic point-editing feature (approximate/elevate are
  its only curve ops; subdivide is an internal helper). splineUtils has
  elevateBezierDegree/approximateSpline/evaluateSpline (array-level).
  Verdicts: Curve-to-Mesh = already covered by the library sweep node
  (probe: sweep profile+path graph, no new code). Resample/Subdivide/
  Reverse/Trim = D (deferred): a Phase-0 helper would need bspline surgery
  via evCurveDefinition + curve reconstruction, research-grade scope.
  Possible Wave 3b instead: bnSketch builders as value helpers wrapping
  newSketch + sk* calls and returning the Sketch value.
  **Wave 3b probed 2026-12-13 — NOT value builders (deferred, research):**
  fetched sketch.fs shows newSketch/newSketchOnPlane are FEATURE functions
  (context+id, recordParameters + startFeature, value.sketchPlane is
  Query/Plane) returning a Sketch; skPoint/skLineSegment/skCircle/skSpline
  mutate that Sketch and require skSolve(sketch) before entities exist;
  consumption is via sketch-entity queries (e.g. qSketchRegion) + extrude.
  A node version needs capture-returning statement defs (var sketch =
  newSketchOnPlane(...)), solve ordering across nodes, and entity-query
  wiring — a subsystem, not helpers. Do not ship a half-fit; design spike
  first (live probe: sketch rectangle -> extrude through generated graph).
  **Wave 3b design spike 2026-12-13 (signatures pinned from fetched
  sketch.fs/query.fs):**
  - Capture mechanism: `UtilityStatementDef` gains optional
    `capture?: { outputKey: string; type: string }`. When present,
    graph-codegen allocates a sketch variable (e.g. `sketch0`),
    registers it in variableMapping under `${nodeId}:${outputKey}`
    (same channel as context/id outputs), and the statement emits
    `var sketch0 = newSketchOnPlane(contextN, id + "n_...", {...});`
    instead of a discard call. `NodeFeaturescriptInfo` stays
    single-line; no pipeline change beyond allocation.
  - `bnNewSketch`: capture statement over std `newSketchOnPlane`
    (context,id,value) returning Sketch; single input `sketchPlane`
    (Plane). Plane source: curated `plane(origin, normal)` override
    (scraped entry is untyped; mirror the qUnion curation) —
    `plane(vector(0,0,0)*millimeter, vector(0,0,1))` for world XY.
  - Entity builders as Phase-0 value helpers returning the sketch
    (mutation + `return sketch`): `bnSkPoint(sketch, pointId,
    position)`, `bnSkLineSegment(sketch, lineId, start, end)`,
    `bnSkCircle(sketch, circleId, center, radius)` with Vector2d
    ports from existing vector() nodes; entity ids are editable
    string-literal ports (must be unique per sketch — honest literals,
    not auto-ids). Value shapes pinned: skPoint `{"position": v}`,
    skLineSegment `{"start": v, "end": v}`, skCircle `{"center": v,
    "radius": q}` (sketch.fs:304/325/445).
  - `bnSkSolve(sketch)` helper = `return skSolve(sketch);`
    (skSolve returns Sketch, sketch.fs:274).
  - Consumption: curated `qSketchRegion(featureId)` override (Id ->
    Query, query.fs:1790) wired from bnNewSketch's id output into
    extrude `entities`. Solve-order enforcement: Build-time check over
    the flattened pipeline — the chain from a bnNewSketch to its
    qSketchRegion consumer must pass through bnSkSolve after the last
    entity helper; v1 = named warning, refusal after live probe.
  - First live-probe questions: (1) does an exact-coordinate closed
    profile (4 bnSkLineSegment sharing endpoints) form a region after
    solve, or is a bnSkCoincident helper required? (2) does
    newSketchOnPlane with a Plane value record parameters cleanly
    inside our defineFeature context chain? (3) sketch-then-solid
    interleaving under one context chain.
  - Corpus unblock mapping: #2 knob (circle profile -> extrude disc;
    teeth still need subtractive cutters), #5 flange (disc + bolt
    holes via sketch-point hole features or extrude-cut circles),
    #6 loft (sketch-region profiles), #4 spring remains hardest
    (helix is sketch-driven; sweep profile+path queries still need a
    helix-edge source).
- Wave 4 — publish + polish: promote inline helpers to the published
  blender.fs studio (Phase 1 import line present in generated source), grey
  out C/D palette entries with their reasons.
  **Wave 4 spike 2026-12-13 (design only, grounded in current code):**
  - *Library studio:* one published Feature Studio (working name
    `blender.fs` in a dedicated library document) holding every bn*
    helper. Generated studios import it exactly like std geometry.fs:
    a triple-path import emitted through the existing dependencies
    channel (NodeFeaturescriptInfo.dependencies) with the
    upload-time version-pin refresh (resolveImportVersion,
    featurestudioupload.ts:362) re-pinning the library version the
    same way cross-document std pins refresh today. Generator change
    is then small: nodes register a library dependency instead of
    inlineHelpers; the dedupe/conflict logic retires, replaced by a
    loud refusal when the pinned library version lacks a helper.
  - *Open questions for the live probe:* (1) can the extension create
    the library document/element via API, or must the owner create it
    once in the UI and paste/bind its ids (setup step)? Extension
    OAuth scopes during drives hint UI-creation is the safe path.
    (2) Sharing: a public library doc others can import vs per-user
    private copies — versioned import pins make either work; public
    is better UX, private is simpler permissions. (3) Cutover:
    dual-path (inline fallback when unbound) doubles emission paths
    and test surface; recommend library-required with a loud setup
    error, inline kept only behind a dev flag during migration.
  - *Greyed C/D palette entries:* catalog gains optional
    `blockedReason`; palette includes blocked entries (today
    nodeableEntries filters them out, catalog-node-factory.ts:259)
    rendered disabled with the reason as tooltip. Factory already
    refuses non-nodeable (line 249) — no creation path changes.
    Entries to grey: Euler/Quaternion conversions (no std quaternion
    type — see Wave 3 notes), Resample/Subdivide/Reverse/Trim curve
    ops (no std ops), in-graph parametric dimple count (templates
    are scaffolding, not node generation). Each reason must cite the
    probe that deferred it, reusing the corpus verdict texts.

### Example-graph test corpus (owner-requested 2026-12-13)

Beyond the small pinned fixtures (cube/chamfer, pattern, transform, math,
enum), add progressively richer generated graphs as regression tests. These
are test graphs first — a failure is a codegen/library defect to fix, not a
reason to weaken the example until it passes.

Candidates, in priority order:

1. **Golfball generator (first).** Sphere blank plus dimple cutters
   distributed over the ball, subtracted as one parametric feature.
   Expose ball diameter (and dimple radius/depth/count if the graph can
   generate that many placements idiomatically). Start with a feasibility
   probe for the distribution mechanism — e.g. Fibonacci-sphere points via
   bn math/array nodes + instancing, or patterned rings via transforms —
   and only then pin the fixture. If hundreds of boolean cuts are
   impractical in one feature, ship the largest honest reduced prototype
   and record the limitation in the fixture test; do not substitute an
   unrelated mini-graph and call it coverage.
   **Feasibility probe 2026-12-13 (one-dimple prototype):** sphere and
   booleanBodies are palette nodeable (statement path); sphere emits
   `sphere(context, id + "n_...", {"center": qUnion([]), "radius": ...})`
   (the empty-qUnion center default itself needs a validity check) and
   booleanBodies emits `booleanBodies(context, id, {...})` (NOT opBoolean —
   the feature-level call). BLOCKER found: wiring qCreatedBy(ball).return →
   booleanBodies.targets and qCreatedBy(cutter).return → .tools collapses
   assembly to the structural orphan error (`});` at line 9, header only),
   while the same graph with unwired query inputs assembles fine and every
   node emits correctly in isolation. Wired-query booleans are the core
   golfball pattern (and any real subtract/intersect graph), so this defect
   gates the fixture — filed as its own issue; fix before pinning. Dimple
   distribution (Fibonacci points vs rings) remains unprobed behind it.
   **Update 2026-12-13:** blocker fixed (#104 post-order flatten) and
   scaling proven: curated qUnion + ArrayLiteralNode<Query> union 12
   Fibonacci-literal cutter placements (JS-side generator; graph grows
   linearly per dimple). Parametric-in-graph dimple COUNT (generate
   points inside the graph via MapArrayNode/templates) remains D —
   templates are text scaffolding, not wired node generation. A real
   ~300-dimple golfball via generator-built graph is untested for FS
   performance; live L4 still pending Brave debug-port relaunch.
2. **Knurled knob / gear-like blank.** Cylinder with repeated tooth cuts or
   additions via circularPattern, centre hole, chamfer/fillet. Stresses
   circular patterns + booleans + hole features together.
   **Probe 2026-12-13: BLOCKED on primitives.** The cached spec set (97
   features) has NO cylinder and NO box — only cube (single sideLength),
   sphere, cone-less primitives; round blanks would come from extrude/
   revolve, which need sketch profiles (Wave 3b deferred subsystem).
   circularPattern itself is nodeable with the fixture-proven shape
   (entities=qCreatedBy(...), instanceFunction omitted), but without a
   round blank there is nothing sensible to pattern. Revisit after
   Wave 3b. Interim buildable variant: cube blank + subtractive cube
   cutters (the golfball pattern with cubes) — see vent plate below.
3. **Perforated vent plate / enclosure cover.** Plate with a two-axis hole
   field (nested linear patterns if supported), shell and fillets. Stresses
   nested patterns and query-based hole placement.
   **Probe 2026-12-13:** no box/plate primitive (cube is equal-sided), so
   the plate is a cube; square perforations via small cube cutters +
   boolean SUBTRACTION (golfball pattern, linear placements) are buildable
   today. Round holes via the hole feature remain unprobed (locations/
   initEntities query wiring). Shell/fillet on a cube blank are covered
   by existing fixtures.
4. **Spring / coil.** Helix path swept with a circular profile. Stresses
   helix + sweep + curve queries — paths no current fixture exercises.
   **Probe 2026-12-13: BLOCKED on profile/path queries.** Cached helix spec
   is sketch-driven (initEntities/axis/edge/startPoint/endPoint queries,
   height/revolutions quantities); sweep needs profiles + path queries.
   No circular profile face source exists without cylinder/sketch
   (Wave 3b gate). Revisit with the sketch subsystem.
   **Spike update 2026-12-13:** Wave 3b changed the picture — the sweep
   PROFILE side is now solved (bnSketchRegion of a bnSkCircle profile).
   Helix spec read from cache: axisType SURFACE/AXIS/CIRCLE,
   pathType TURNS/PITCH, endType HEIGHT/END_POINT, startType
   START_ANGLE/START_POINT, revolutions/height quantities. Remaining
   unknowns, all live-probe territory: (1) helix creation inputs from
   our primitives — initEntities/startPoint/axis presumably take
   sketch-entity queries (only qSketchRegion exists for regions; no
   curated sketch-line/point entity query), or a SURFACE axis face
   (qFacesParallelToDirection can isolate disc caps, not the
   cylindrical side face a spring wraps); (2) the helix edge as sweep
   path via qCreatedBy(helix, EDGE); (3) sweep profile orientation at
   the helix start tangent. Spring stays blocked pending that probe;
   do not guess the initEntities semantics from the spec alone.
5. **Pipe flange.** Disc with bolt-hole circle (circularPattern), centre
   bore and counterbore. The "ordinary manufacturable part" sanity graph:
   if this cannot be built parametrically, the library is not done.
   **Probe 2026-12-13: BLOCKED on the disc.** No cylinder primitive in the
   cached specs (same gate as #2); bolt-hole circle via circularPattern is
   nodeable, but there is no disc to drill. Revisit after Wave 3b.
   **Update 2026-12-13:** Wave 3b v1 unblocked it at codegen level —
   flange-graph.test.ts pins disc (r20 x 6mm) minus one holes sketch
   (bore r6 + 6x bolt r2 on r12 bolt circle) extruded REMOVE. Live
   region semantics still pending the Brave probe.
6. **Bent tube / lofted transition (probe first).** Sweep along a bent path
   or loft between primitive-derived profiles, only if the cached specs
   expose workable profile/path queries without the deferred sketch
   subsystem.
   **Probe 2026-12-13: BLOCKED, same gate.** Loft takes
   sheetProfilesArray/wireProfilesArray (Query arrays); sweep takes
   profiles + path Queries; revolve takes entities + axis Queries. There
   is no in-graph face/edge selection utility curated (only qCreatedBy/
   qUnion/qOwnedByBody), and no primitive face source to select from
   without sketches. Revisit with Wave 3b (sketch profiles + face/edge
   query utilities).

Acceptance per example: build the graph programmatically through the
catalog factory + cached resolver (the fixtures-wave method — no
hand-authored JSON except captured owner graphs); pin
`qa/fixtures/<name>-graph.json`; unit test deserializes it and asserts the
key FeatureScript emissions with no unresolved refs; browser harness loads
it, checks fit-on-open/node+connection counts, Build success and zero
console/page errors. Where the graph has Define parameters, assert at
least one non-default value through codegen. Add harnesses to the deploy
workflow selectively (representative paths only — Actions minutes are
scarce); golfball additionally gets the full live L4 drive
(Build/Upload/Run into the open Part Studio) as first-of-kind geometry.

## Risks / probes before coding

1. Units: Blender math is unitless; FS ValueWithUnits is unit-checked for
   trig/sqrt/lengths. Decide unitless-number sockets with casts at op
   boundaries vs forced mm/deg literals — affects every Wave-1 signature.
   **Resolved 2026-12-13 (reversible default):** unitless `number` sockets
   for invented scalar wrappers (`bnPow`, `bnMod*`, `bnLerp`, smoothstep,
   hash, …) — they are pure number functions with no FS unit semantics, and
   forcing mm/deg literals onto them would fight every Blender graph this
   library exists to translate. Quantity typing stays only where the std
   signature is already quantity-based (the mathexpr overload precedent:
   1-arg unitless + 2-arg quantity-preserving floor/ceil/round/sqrt), so a
   length feeding `sqrt` keeps its unit through the overload while a bare
   number uses the unitless arm. Angle inputs (rotate/euler) follow the std:
   rotations take `ValueWithUnits` in degrees at the op boundary, scalars
   stay unitless. Revisit only if a live probe shows a std op rejecting a
   unitless value the overloads promised to accept.
2. Euler order (Blender XYZ) and quaternion convention (w,x,y,z) must be
   probed against rotationMatrix3d composition, not assumed.
   **Probed 2026-12-13:** there is NO quaternion type/function and NO euler
   function anywhere in the fetched std sources (vector.fs/transform.fs/
   sketch.fs/editCurve.fs/boolean.fs greps empty). Euler<->Quaternion is
   therefore D (deferred): it would be hand-rolled helper math over
   arrays/vectors with an unprobed XYZ composition convention — do not ship
   unprobed numeric semantics. The certain subset shipped instead:
   bnAxisAngleToTransform (rotationMatrix3d + transform, both verified). Revisit
   only with a live numeric probe (feature + measured body).
3. Bit Math needs FS integer bitwise ops — existence unverified.
4. Flip Faces / Convex Hull judged C from scrape greps; re-grep FsDoc for
   reverse*/hull* before locking them out.
5. Library-studio publishing round-trip (creating/versioning a second
   studio, its import path string) is unbuilt — Phase 1 needs one real
   Onshape round-trip, i.e. it joins the #88 owner-present live session
   scope.
6. Approximate reads (evFaceTangentPlane, evApproximateCentroid) must be
   labelled approximate in the UI, not "Normal"/"Position".

## Non-goals

Shader shading nodes (verdict D). Per-element field evaluation as a concept
— Query chains + whole-entity loops are the substitute, by design, not a
temporary approximation.
