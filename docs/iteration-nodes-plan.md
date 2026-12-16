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

## Design: loop groups

A loop is a group definition with `kind: "loop"` plus loop settings,
instanced like a group:

- Instance inputs: `context`, `id`, plus the bound —
  either `count` (number) for a bounded loop, or an `array` input whose
  `size()` bounds an array loop.
- Inside the loop body, boundary outputs expose:
  - `index` (number) — always;
  - `item` (element type) — array loops only, typed from the array;
  - carried sockets — declared on the definition: each has an initial
    value wired on the instance, is readable/writable inside the body,
    and its post-loop value is the instance output. This is the
    accumulation idiom: carried `Query` initialized `qNothing()`,
    `qUnion(carried, qCreatedBy(...))` per iteration.
- Codegen (statement loops first): members emit inside
  `for (var index = 0; index < bound; index += 1) { ... }` in the
  containing feature function, mirroring statement-group capture/id
  rules (`id + "n_<memberId>"`, context pass-through). Carried vars are
  declared before the loop and assigned at body end.
- Value loops (outputs defined inside, used after) reuse carried
  sockets: an output socket = a carried socket whose final value is
  read after the loop.

## Phases

1. L1 schema: `GroupDefinition.kind: "loop"`, loop settings
   (`bound: {type:"count"} | {type:"array"}`), carried socket list;
   serialization round-trip; palette/creation from selection
   ("Loop selection" menu action next to Group selection).
2. L2 codegen: statement loops with index + carried sockets; unit
   tests mirroring group-function tests; validation (carried socket
   must be wired inside body or flagged; bounded-for limits reused).
3. L3 fixture: `golfballloop-graph.json` — 12 dimple cutters via one
   loop (carried qUnion of cutter bodies, direction from an array
   literal via `qNthElement`… index into a Vector array), live-proven
   like the corpus. Replaces the 79-node unrolled golfball pattern
   where geometry allows.
4. L4 array loops: `item` socket typing from the array input; dice
   pips (9 iterations, carried query) as second fixture.

## Non-goals

- While/until loops (FeatureScript has no `while` need here; bounded
  and array loops cover the generator patterns).
- Nested-loop special UI: loops compose as groups already do.
