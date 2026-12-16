# Iteration nodes: loop subgraphs (plan, 2026-12-15)

Owner ask: "better iterative nodes made/used" for large graphs (golfball
79n, present, knob 91n carry long unrolled chains).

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
