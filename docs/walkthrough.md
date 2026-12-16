# Walkthrough: building with the node editor

A graph is a set of typed nodes wired together. The editor compiles it to
FeatureScript, writes that into a Feature Studio, and can insert the result
as a custom feature in a Part Studio. This tour covers everything in the
panel in the order you'll use it.

## The loop: Build → Upload → Run

- **Build** compiles the graph and shows problems in the Build Log (the
  slim strip at the bottom; counts visible, click to expand — it opens on
  its own when something fails).
- **Upload** writes the generated FeatureScript to the graph's Feature
  Studio. A diff dialog (**Overwrite**) confirms first when the studio
  already holds different code.
- **Run** inserts (or updates) the feature in the open Part Studio from
  the uploaded code. Run never uploads for you: if the graph was never
  uploaded, it stops and tells you to Upload first.
- **Save / Open** store the graph itself (the node diagram) in the
  document, separately from Upload. The graph's name at the top is a
  switcher — click it to open a different saved graph in this document.

## Your first graph

1. Delete the sample nodes, or start from an empty canvas.
2. Press **F3** (or right-click the canvas) and search the palette:
   add a **Define Feature** node. Its title becomes your feature's name.
3. Drag a wire from Define's output area and drop it on empty canvas:
   an **Auto Input** node appears (grey). That dropped wire *is* the
   input — type a literal, or keep wiring into it.
4. Add a modeling node (e.g. **Cube**) from the palette, wire
   `context` → `context` and `id` → `id` through your nodes in order,
   set literals on the nodes (numbers accept units, e.g. `30 mm`).
5. End the chain with an **Output Feature** node. **Build**, then
   **Upload**, then **Run** — the feature appears in the Part Studio.

Parameter rules that bite everyone once: only real feature parameters
can be wired into a Define node (transforms and queries cannot — they
live inside the graph), and every node in the chain needs its `context`
and `id` wired or it will refuse to build.

## Node kinds worth knowing

- **Catalog features** (the palette): Onshape's own features
  (extrude, chamfer, patterns, hole, loft…) plus the Blender-style
  helpers (`bn*`: join/delete geometry, sketch builders, transforms,
  queries like `qCreatedBy`, `qUnion`, `ev*` measurements).
- **Math expressions**: type formulas with units (`width - 2 * thickness`)
  instead of wiring calculator nodes. Plain numbers and `Vector3`
  literals can be typed inline wherever a value belongs; the Vector3
  editor stacks x/y/z vertically.
- **Sketch pad**: on sketch-builder nodes you can draw points directly
  and they become a spline/line profile — no persistent-sketch node
  needed (loft between two drawn profiles works today).
- **Groups**: select nodes → right-click → **Group selection**
  (Ctrl+Shift+G). The selection collapses to one instance node backed
  by a generated function; Tab enters it, Tab again exits.
- **Frames**: select nodes → **Frame selection** (Ctrl+G). Frames are
  presentation-only sections; collapse one and its members stack
  vertically inside it. The corpus graphs (golfball, knob, dice…) ship
  framed this way.
- **Bounded For / For Each**: template loops for simple repeats.
  Graph-structured loop groups (index/carried values) are designed in
  `docs/iteration-nodes-plan.md`.

## Studios: one per graph

Every graph writes to **its own Feature Studio** — Upload replaces that
studio's contents wholesale; no other graph is touched.

- Right-click the **Define** node → **Move graph to studio…** to rebind
  the whole graph to another studio, or create a new one. The old
  studio is left untouched; the next Run inserts from the new studio.
- Right-click a **group** → **Move group to studio…** to assign that
  group's generated function elsewhere. Default is the graph's studio.

## Taming big graphs

- Right-click canvas → **Organize layout** (Ctrl+Shift+O): dependency
  columns with crossing-aware ordering, then fit.
- **Frame selection** sections a sprawling graph; collapse frames to
  stacked member blocks while you work elsewhere.
- **Group selection** turns a repeated sub-chain into one node —
  golfball-style repetition is the target case for loop groups (above).

## When something is red

- Node chips/badges mark the failing node; the Build Log strip shows
  counts and expands on errors. Copy button grabs the log text.
- "…needs X from Y (function): the source did not provide…" means a
  wire is connected to the wrong output kind — check the source node's
  outputs (`return` vs `context`/`id` are different wires).
- "Run Upload first" (namespace stage) means this graph's feature
  isn't in its studio yet — Upload, then Run.

## Shortcuts

| Keys | Action |
|---|---|
| F3 | Search / palette |
| Ctrl+G | Frame selection |
| Ctrl+Shift+G | Group selection (Tab to enter/exit) |
| Ctrl+Shift+O | Organize layout |
| Ctrl+C / Ctrl+V, Del | Copy / paste / delete selection |

Deeper docs: `docs/extension-setup.md` (installing the extension),
`AIREADME.md` (repo map and deploy), and the in-panel help topics.
