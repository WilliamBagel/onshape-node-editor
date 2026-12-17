# Iteration nodes: loop subgraphs (plan, 2026-12-15)

Owner ask: "better iterative nodes made/used" for large graphs (golfball
79n, present, knob 91n carry long unrolled chains).

## Status (2026-12-16): implementation vs plan

- **L1 shape deviates additively**: loop settings live in
  `GroupDefinition.loop` (`{boundType: "count"|"array", carried: string[]}`)
  instead of `kind: "loop"`. Round-trip serialization, loop boundary
  sockets, and the "Loop" context-menu action are wired.
- **L2 codegen**: count-bound loops compile to a helper function whose body
  is wrapped in `for (var loopIndex = 0; loopIndex < loopBound; loopIndex += 1)`.
  Per-iteration statement ids use an array-indexed constant suffix
  (`loopIdSuffixes[loopIndex]`, a 128-entry literal array) — a mutable
  string accumulator (`suffix = suffix + "n"`) kernel-ERRORs even at
  count=1 (live-proven).
- **L4 array loops**: `items` boundary input -> bound `size(items)`,
  `element` feeds `items[loopIndex]`, carried values still work. Live
  proof `ZLoopArr3`: loop over `[30,40,50] mm`, carried total + element
  sized cubes 30/70/120 mm, top-level boolean subtracts the first cube —
  inserted clean.
- **Loop UI** in `GroupConfigPanel` (Loop section: enable toggle,
  count/array bound select, carried checkboxes) + editor control
  `setGroupLoopSettings` (validates carried in+out pairs, array items
  input). Live-verified 2026-12-16: entering a group surfaces the rail;
  rail click opens the panel with `group-loop-enabled`; enabling sets
  boundary loop `{"boundType":"count","carried":[]}`.
- **Live kernel boundary**: statement-only loops insert (K6 count=1,
  `ZLoopArr3` count=3). `qCreatedBy(...)` inside the loop body kernel-ERRORs
  in every tested variant (V3–V16, K2/K5, V12C1); the loop
  sketch-extrude chain (bnNewSketch/bnSk*/extrude) also kernel-ERRORed in
  the tested shape (~03:40 bisection). A loop collecting per-iteration
  bodies into a carried `Query` is therefore NOT live-insertable yet.
  `golfballloop-graph.json` pins emission shape only, not a live-proven
  feature.

## What exists today

- `BoundedForNode` / `ForEachNode` (`src/app/rete/nodes/arraynodes.ts`):
  statement nodes whose body is a raw FeatureScript template string
  (`bodyTemplate` with `{index}`/`{item}` substitution). No graph-wired
  body, no loop-carried values — accumulation across iterations is
  impossible without reaching outside the template. No fixture uses them.
- Groups (`group-instance`): wired subgraphs compiled to one FS function
  per definition. Collapse exists; iteration does not.
- Frames: visual grouping with collapse. Organize layout exists
  (dependency columns, barycenter ordering since 2026-12-15) — canvas
  menu: Organize layout / Frame selection / Group selection.

## Design and implementation notes

The initial proposal below is historical; the implementation status above
is authoritative where they differ. A loop uses additive
`GroupDefinition.loop` settings rather than a separate group kind. Its
boundary exposes `index`, optional array `items`/`element`, and carried
values. Iterations compile inside a helper function; statement-node ids
use `loopIdSuffixes[loopIndex]` to remain unique.

A carried `Query` is representable in codegen, but do not infer live
support for accumulating geometry: Onshape kernel-insert rejected every
tested shape with `qCreatedBy` in the loop body, including the golfball
fixture shape. Current live-proven loop bodies are value/primitive
statement paths, not entity-creating sketch/extrude or query-collection
chains. Keep `golfballloop-graph.json` emission-only until a different
kernel-compatible body is demonstrated live.

## Phase ledger

1. **L1 schema/UI: implemented**, with the additive schema deviation
   documented above; serialization round-trip and Loop context-menu
   action are present.
2. **L2 codegen: implemented**, including count bounds, index/carried
   values, validation, and unique per-iteration ids. Live support is
   limited by the kernel boundary above.
3. **L3 golfball geometry loop: blocked / not live-proven.** The fixture
   pins generated source only. Do not treat it as replacing the existing
   79-node golfball graph.
4. **L4 array loops: implemented and live-proven** for value/primitive
   iteration (`ZLoopArr3`). Array-driven repeated sketch/extrude/query
   geometry remains unproven and kernel-blocked in tested variants.

## Non-goals

- While/until loops (FeatureScript has no `while` need here; bounded
  and array loops cover the generator patterns).
- Nested-loop special UI: loops compose as groups already do.
