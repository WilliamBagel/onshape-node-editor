# Live-session proofs

Durable, fill-in evidence for the owner-present P0 live session in
[#88](https://github.com/WilliamBagel/onshape-node-editor/issues/88).
This directory was created by
[#91](https://github.com/WilliamBagel/onshape-node-editor/issues/91)
as preparation only: it holds a checklist and a blank evidence
template. **No live session has been run for this template, and a
blank or partially blank copy is UNVERIFIED — it is not evidence
that anything passed.**

## Purpose

[#88](https://github.com/WilliamBagel/onshape-node-editor/issues/88)
is the P0-loop proof: run the whole loop against live Onshape, in
the registered dev document, with the owner present — upload a
graph to a Feature Studio, insert it as a feature in a Part Studio,
rebuild the part, save/reload/reopen with identical graph and
generated FeatureScript, see debug values in the grid, and see
failures/successes in the log panel without devtools.

Units and harnesses stub both Onshape APIs, so green tests do not
show the loop ever ran live. The filled template is the artifact
that closes that gap: ids, timestamps, the generated-source diff
result, verbatim failure text, and a screenshots list, filed as an
evidence note on #88 (its criterion 5).

## Why not `tmp/`

Evidence must not live only in `tmp/`:

- `tmp/` is gitignored (`/tmp/` in `.gitignore`) and untracked, so
  anything kept only there is invisible to anyone reviewing the
  repo later and can be wiped without a trace.
- `tmp/qa-runs/` is owned by the QA harnesses; files there are
  run output, not a curated record, and stale files beside fresh
  ones are a known harness defect class in this repo.

A filled copy under `docs/proofs/` is committed, reviewable, and
stays next to the issue it evidences.

## Contents

- [`p0-live-session.md`](p0-live-session.md) — the blank template.
  Do not fill the original in place and do not turn it into a
  worked example claiming success; copy it (below) and fill the
  copy during the live session.
- Filled session copies: `docs/proofs/live-sessions/YYYY-MM-DD-p0-live-session.md`
  (created at session time; none exists yet).

## How to run the P0 live session

1. Copy the template (next section) and open the copy before
   starting the session.
2. Confirm which checkout/build the editor is actually serving
   (branch + git sha go in the template header) and that the
   session is in the registered dev document, per #88.
3. Work through the numbered steps in the template in order;
   steps 1–4 mirror #88 criteria 1–4 exactly, step 5 is the
   additional nested-group check from #91. Fill each field as you
   observe it — especially failure text, copied verbatim, and the
   PASS/FAIL verdict for the step.
4. Capture screenshots as you go and list them in the template's
   screenshots list.
5. Sign off, commit the filled copy, and file the evidence note
   on #88 (ids, timestamps, generated-source diff result,
   screenshots) per #88 criterion 5. Do not close #88 or #91 from
   the evidence alone; defects found become permanent named
   harness/unit assertions in the same change, per repo rule
   (#88 criterion 5).

## How to copy and fill the template

```sh
mkdir -p docs/proofs/live-sessions
cp docs/proofs/p0-live-session.md \
   docs/proofs/live-sessions/$(date +%F)-p0-live-session.md
```

Then edit only the copy:

- Replace every `<fill in during the session>` placeholder with
  what was actually observed.
- If a step was not run or could not be completed, leave its
  verdict unchecked / mark FAIL and say why in the failure field.
  A blank is "not run", never a pass.
- Paste failure text exactly as shown; do not paraphrase it into
  the failure field.
- For step 2, attach the generated FeatureScript before/after
  sources (or paste the diff summary in the provided field) so
  the diff result is checkable, not asserted.

## Fields required in a filled copy

A copy counts as evidence only when all of these are filled:

- Date/time (with timezone) and that the session was owner-present.
- Git sha (full) + branch, and the checkout/build confirmed served.
- Feature Studio: `did`, `wvm`, `wvmid`, `eid`, and microversion.
- Part Studio: `did`, `wvm`, `wvmid`, `eid`.
- Inserted feature: `featureId` and the `featureType` observed.
- One result block per numbered step: what was done, what was
  observed, failure text verbatim (or "none observed"), and a
  PASS/FAIL verdict.
- Step 2 generated-FeatureScript diff result (attached sources or
  pasted diff summary).
- Screenshots list, and the sign-off line.

## Mapping to #88

| Template step | #88 criterion |
| --- | --- |
| 1. Upload → insert → rebuild, from the toolbar | 1 |
| 2. Save / reload / reopen identical (nodes/values/connections/positions) + generated FeatureScript diff | 2 |
| 3. Debug values in the grid for the default sample | 3 |
| 4. Failures/successes visible in the log panel without devtools (failure text verbatim) | 4 |
| 5. Nested-group save/reload identity check (additional, from #91; round-2 ponder: Rete import order is the likely break point) | — (extra) |

## What this is not

- No harness assertion is added with this template (#91
  criterion 3). A pending/stubbed live check would be a silent
  green; whether any such check should exist rides with the
  owner session on #88.
- The blank template claims nothing. Until a copy is filled in
  during a live session, the P0 loop remains unproven against
  live Onshape, however green the stubbed tests are.

## Related docs

- [`../../README.md`](../../README.md) — project overview and setup.
- [`../../AIREADME.md`](../../AIREADME.md) — repo map (live/dead/absent state).
- [`../design-rules.md`](../design-rules.md) — binding conventions.
- [`../extension-setup.md`](../extension-setup.md) — extension registration/setup.
- [#88](https://github.com/WilliamBagel/onshape-node-editor/issues/88) —
  the owner-present P0 live-session proof this evidence supports.
- [#91](https://github.com/WilliamBagel/onshape-node-editor/issues/91) —
  this preparation card.
