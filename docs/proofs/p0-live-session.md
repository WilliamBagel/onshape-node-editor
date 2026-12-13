# P0 live session — evidence template

> **UNVERIFIED TEMPLATE.** This file is blank by design. A blank
> or partially filled copy is **not evidence** that any step was
> run or passed. Copy this file first (see
> [`README.md`](README.md)), then fill the copy **during** the
> live, owner-present session for
> [#88](https://github.com/WilliamBagel/onshape-node-editor/issues/88)
> (prepared by
> [#91](https://github.com/WilliamBagel/onshape-node-editor/issues/91)).
> Steps 1–4 below mirror #88 criteria 1–4 exactly, in order.
> Step 5 is an additional check from #91 and does not replace
> any of steps 1–4.

## Session header

| Field | Value |
| --- | --- |
| Date / time (with timezone) | `<fill in during the session>` |
| Owner present? Operator name | `<fill in during the session>` |
| Registered dev document (name / how confirmed) | `<fill in during the session>` |
| Git sha (full) | `<fill in during the session>` |
| Branch | `<fill in during the session>` |
| Checkout/build actually served (how confirmed) | `<fill in during the session>` |

## Elements and inserted feature

### Feature Studio

| Field | Value |
| --- | --- |
| `did` | `<fill in during the session>` |
| `wvm` | `<fill in during the session>` |
| `wvmid` | `<fill in during the session>` |
| `eid` | `<fill in during the session>` |
| Microversion | `<fill in during the session>` |

### Part Studio

| Field | Value |
| --- | --- |
| `did` | `<fill in during the session>` |
| `wvm` | `<fill in during the session>` |
| `wvmid` | `<fill in during the session>` |
| `eid` | `<fill in during the session>` |
| Microversion (record if displayed) | `<fill in during the session>` |

### Inserted feature

| Field | Value |
| --- | --- |
| Inserted `featureId` | `<fill in during the session>` |
| `featureType` observed | `<fill in during the session>` |

## Steps

For every step: record what was actually done and actually
observed, copy any failure text **verbatim**, and tick exactly
one verdict. An unticked verdict means the step was not run —
never a pass.

### Step 1 — Upload → insert → rebuild, from the toolbar (#88 criterion 1)

#88 requires: from the toolbar, the graph uploads to a Feature
Studio, inserts as a feature in a Part Studio, and the part
rebuilds; record `did`/`wvm`/`wvmid`/`eid` for both elements and
the inserted feature id (header above).

- Toolbar action(s) used (exact labels clicked):
  `<fill in during the session>`
- Upload result observed: `<fill in during the session>`
- Insert result observed:
  `<fill in during the session>`
- Part rebuild observed (what changed / evidence):
  `<fill in during the session>`
- Failure text (verbatim, or "none observed"):
  `<fill in during the session>`
- Screenshots for this step: `<fill in during the session>`

- [ ] PASS — step 1 observed as required by #88 criterion 1
- [ ] FAIL — step 1 not observed / not completed (see failure text)

### Step 2 — Save / reload / reopen identical + generated FeatureScript diff (#88 criterion 2)

#88 requires: save the graph, reload the page, reopen — identical
nodes/values/connections/positions/generated FeatureScript.
Record the observed result for each item separately; do not
assert identity without the diff.

- Saved at: `<fill in during the session>`
- Page reloaded and graph reopened at:
  `<fill in during the session>`
- Nodes identical? Observed result:
  `<fill in during the session>`
- Values identical? Observed result:
  `<fill in during the session>`
- Connections identical? Observed result:
  `<fill in during the session>`
- Positions identical? Observed result:
  `<fill in during the session>`
- Generated FeatureScript before save (attached file / location):
  `<fill in during the session>`
- Generated FeatureScript after reopen (attached file / location):
  `<fill in during the session>`
- Generated FeatureScript diff result (attach/paste diff summary):

  ```diff
  <paste the diff summary here during the session — or "no differences" only if the diff was actually run and showed none>
  ```

- Failure text (verbatim, or "none observed"):
  `<fill in during the session>`
- Screenshots for this step: `<fill in during the session>`

- [ ] PASS — step 2 observed as required by #88 criterion 2
- [ ] FAIL — step 2 not observed / not completed (see failure text)

### Step 3 — Debug values in the grid for the default sample (#88 criterion 3)

#88 requires: debug values appear in the grid for the default
sample.

- Default sample loaded (how confirmed):
  `<fill in during the session>`
- Debug values observed in the grid (paste the values seen):
  `<fill in during the session>`
- Failure text (verbatim, or "none observed"):
  `<fill in during the session>`
- Screenshots for this step: `<fill in during the session>`

- [ ] PASS — step 3 observed as required by #88 criterion 3
- [ ] FAIL — step 3 not observed / not completed (see failure text)

### Step 4 — Log panel visibility without devtools (#88 criterion 4)

#88 requires: failures/successes visible in the log panel
without devtools; capture any failure text verbatim.

- Devtools closed during this check? (how confirmed):
  `<fill in during the session>`
- Success messages visible in the log panel (paste verbatim):
  `<fill in during the session>`
- Failure messages visible in the log panel (paste verbatim):
  `<fill in during the session>`
- Anything needed devtools to see (describe, or "nothing"):
  `<fill in during the session>`
- Failure text (verbatim, or "none observed"):
  `<fill in during the session>`
- Screenshots for this step: `<fill in during the session>`

- [ ] PASS — step 4 observed as required by #88 criterion 4
- [ ] FAIL — step 4 not observed / not completed (see failure text)

### Step 5 — Nested-group save/reload identity check (additional, from #91)

Additional check (#91 criterion 2; round-2 ponder: Rete import
order is the likely break point). This step is **not** one of
#88 criteria 1–4 and does not replace step 2. Using a graph with
a nested group: save, reload/reopen, and check the graph comes
back identical — in particular group membership/nesting, which
is where import order would show.

- Nested group used (how the graph/group was obtained):
  `<fill in during the session>`
- Before save: nodes / groups / connections / positions observed:
  `<fill in during the session>`
- After reload/reopen: nodes / groups / connections / positions
  observed: `<fill in during the session>`
- Identity result (what matched, what differed):
  `<fill in during the session>`
- Failure text (verbatim, or "none observed"):
  `<fill in during the session>`
- Screenshots for this step: `<fill in during the session>`

- [ ] PASS — nested-group save/reload identity observed
- [ ] FAIL — nested-group identity not observed / not completed (see failure text)

## Failures — verbatim log

Copy every failure text here exactly as displayed, one row per
failure, in addition to the per-step fields above. Write
"none observed" only if that is what actually happened.

| Time | Step | Failure text (verbatim) | Screenshot |
| --- | --- | --- | --- |
| `<fill in during the session>` | `<fill>` | `<fill in during the session>` | `<fill in during the session>` |

## Screenshots list

| # | File / attachment | Description | Step | Filed where (issue / commit) |
| --- | --- | --- | --- | --- |
| 1 | `<fill in during the session>` | `<fill in during the session>` | `<fill>` | `<fill in during the session>` |
| 2 | `<fill in during the session>` | `<fill in during the session>` | `<fill>` | `<fill in during the session>` |

## Verdict summary

Tick per step, matching the verdicts above. Step 5 is the
additional #91 check; steps 1–4 are #88 criteria 1–4.

| Step | Mirrors | PASS | FAIL |
| --- | --- | --- | --- |
| 1. Upload → insert → rebuild from the toolbar | #88 criterion 1 | [ ] | [ ] |
| 2. Save/reload/reopen identical + generated FeatureScript diff | #88 criterion 2 | [ ] | [ ] |
| 3. Debug values grid for the default sample | #88 criterion 3 | [ ] | [ ] |
| 4. Log panel visibility without devtools | #88 criterion 4 | [ ] | [ ] |
| 5. Nested-group save/reload identity (additional) | #91 (extra) | [ ] | [ ] |

## Sign-off

I confirm this copy was filled in during the live session
described in the header above, and that unfilled or unticked
items were not run or not observed.

Signed: `<name>` — date/time: `<fill in during the session>`

## Automation-proven state before this session (2026-12-13)

> Context only — this does NOT fill the template above. Evidence for
> #88 steps still must be recorded during the owner-present session.

Proven via CDP drives + harnesses before 2026-12-13:

- Build → Upload → Run inserted a feature into the open Part Studio
  (drive27, deploy `2505b34`): POST `/features` 200, feature
  `Fk6XvYNdMS8bL1i_0`, parameter `length=25 millimeter` (spec-range
  adjustment); verified via Part Studio `/features` hasMyNewFeature=true.
- Save to the graph element works (per-key JSON Patch; pre-fix 400
  `Unexpected JsonPointer for object` reproduced and fixed).
- Adopt-by-name binding on Upload/Run (no name prompt on sole-claimant
  documents); role of duplicate graph elements diagnosed.
- Drag-create + drag-parameterize gestures (Playwright harness
  `qa:drag-create`, in deploy CI); magic literals + valid parameter
  types + Enum editing (harness/unit level; Enum panel live-verify
  pending).
- Local stack (undeployed at time of writing): CDP bundle injector,
  load-time provenance, CI-1 dashboard move — see checkpoint.

Still to prove live in this session:

- Replace/update path: a second Run against the same Part Studio
  feature (update in place vs duplicate insert).
- Enum parameter end-to-end (panel → Build → specs show enum param).
- Drag gestures by hand in the real editor (harness-covered, but the
  owner-present session is the human confirmation).
- The #88 criteria steps 1–4 as written, filled into the template
  above during the session.
