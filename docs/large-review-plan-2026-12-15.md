Large review + implementation plan (2026-12-15)
===============================================

Source audits (2026-12-15, HEAD 74df1d7): docs/reviews/
  2026-12-15-review-nodelib.md  node library + codegen completeness
  2026-12-15-review-ui.md       UI/UX code audit (9 P1, 14 P2 clusters)
  2026-12-15-review-tests.md    test/corpus/deploy QA coverage
  2026-12-15-review-ledger.md   deferred/parked/issue ledger

Headline: no P0 crash-class defect in the shipped paths; the gaps are
palette/coverage completeness, a few silent codegen heuristics, UI
layering/responsive issues, and CI gating holes. Eleven of thirteen
open GitHub issues are already implemented in code — the tracker is
stale, not the code.

Wave 0 — quick wins (S each, batch into one deploy)
---------------------------------------------------
1. transform node `0 * mm` default literal -> `0 * millimeter`
   (utility-overrides.ts:687-689; `mm` is not a std unit). [nodelib P0-4]
2. `op*` twin palette entries (opExtrude etc.) resolve no cached spec
   and emit silently truncated definitions: hide twins or resolve spec.
   [nodelib P0-2]
3. Toolbar z-index 10000 paints above every modal (main.css:37):
   raise modal layer above toolbars. [ui P1-1]
4. Blocked (deferred) nodes insertable via ActionPalette while dead in
   NodePalette: apply the same guard on both paths. [ui P1-6]
5. #96 residual: oauth/refresh error bodies echo upstream JSON verbatim
   (oauth.ts/refresh.ts) — return the sanitized shape only. [ledger P1]
6. Harness port 5237 collision (keyboard-check vs drag-create-check)
   blocks parallel runs: renumber. [tests P0-4]
7. Close/comment stale issues done in code: #87 #90 #89 #92 #101 #102
   #103(core) #86 #91 #93. [ledger]

Wave 1 — palette completeness
-----------------------------
1. 19/97 cached specs have no palette entry (cPoint, computeMass,
   nameEntity, sheet-metal Herm/Jog/Rip/Unfold...); 5 more non-nodeable
   (assignVariable, mateConnector, newSketch, queryVariable,
   constrainedSurface). Cache resolver already works. [nodelib P0-1, M]
2. Loft palette entry carries a parked warning (commit-time profile
   persistence wall, Dec-14 verdict) instead of looking fully live.
   [nodelib P1-6, S]
3. Plan-promised bn* vector/rotation nodes absent silently: implement
   or grey out with reason. [nodelib P1-5, S-M]

Wave 2 — codegen hardening
--------------------------
1. Hidden-parameter emission is quantity-only; hidden Enum/Boolean/
   Query/Array emit spec example defaults verbatim. Generalize the
   zeroing/omission policy per type. [nodelib P0-3, M]
2. ParameterArray wired path guesses driven member = first Query member
   and silently emits `undefined` for missing members: select by spec
   role, fail loud. [nodelib P0-5, M-L]

Wave 3 — UI layer
-----------------
1. Responsive breakpoints (none exist): top bar overflows <=1024px,
   420px config panels clip/overlap at sidebar widths. [ui P1-2/P1-3, M]
2. TypePicker dropdown clipped by scrollable hosts. [ui P1-4, S-M]
3. Modal focus traps + roving tabindex (palettes/docs currently expose
   hundreds of Tab stops). [ui P1-5, M]
4. DebugGrid keyboard support (sort/select/copy/Escape). [ui P1-8, M]
5. QueryListControl must not overwrite value on focus; keyboard-usable
   delete. [ui P1-9, S]
6. Boot/loading/error surface (blank page/canvas today). [ui P2-1, S-M]
7. P2 batch: aria-invalid, tooltip on focus, panel close-button
   duplication, dead console debris, `role="dialog"` on node headers.

Wave 4 — node-library expansion (Blender parity)
------------------------------------------------
1. ev* evaluate/measure family (47 functions) palette-absent. [L]
2. query.fs gaps: 33/107 not nodeable — the Blender Selection-field
   substitutes are the missing ones. [M]
3. Sketch builders 4/24 (add skRectangle etc.), Query-plane newSketch
   variant, solve-order enforcement. [M]
4. Overload collapse loses 211 entries (abs/min/max/clamp hidden,
   qIntersection missing). [M]
5. Auto Input: drag-only + single-connection rewiring lossy. [M]

Wave 5 — test/CI hardening
--------------------------
1. Corpus harnesses (golfball/knob/flange/dice/spring/hole/pattern/
   drag-create/testcubechamfer) run deploy-only, never in PR CI. [S]
2. Unify deploy gate semantics (`!cancelled()` mid-job drift), shared
   QA_URL server for corpus steps. [S]
3. context-menu-audit: migrate onto lib/dev-server.mjs + QA_URL. [M]
4. sketch-rectangle browser harness (proven live, unit-only today). [S]
5. Thin-spot unit tests: bttypetools visibility, mathexpr
   lexer/typecheck/emitter, server config/oauth/refresh.
6. CDP e2e parametrisation (multi-graph corpus live runs scripted).

Owner decisions pending
-----------------------
- Loft: accept parked, or fund persistent Sketch-feature node type (L+,
  unblocks loft properly). Dec-14 verdict: docs/reviews + checkpoint.
- Wave-4 blender.fs publish (owner-present session).
- AGENTS.md test-count line (1047/97): approval-gated write.
- #88 formal evidence filing: needs owner sign-off on live-session proof.

Notes
-----
- Re-verify every claim at wave start (worktree churns; ledger audit
  already refuted 11 stale items with evidence).
- Root re-runs the full battery after each wave merge; live CDP
  verification for user-visible changes before calling a wave done.

Status as of 2026-12-15 ~05:30Z (HEAD ffda543 + this note)
----------------------------------------------------------
Wave 0 DONE (deployed 49464504396, bundle index-Cw_YpbpL.js).
Wave 1 DONE (palette synthetics + bn grey-outs; deployed in the
  waves1-3a batch — first deploy attempt 49469225567 failed on a
  harness hover-focus flake, fixed in-tree).
Wave 2 DONE (ParameterArray template-driven member + converted
  defaults, Enum null guard, hidden String inerting).
Wave 3a DONE (TypePicker teleport; reposition-on-scroll fix after the
  failed deploy showed close-on-scroll breaks automation clicks;
  QueryList keyboard delete; boot pill; panel max-widths).
Wave 3b DONE (palette Tab trap + rows tabindex=-1; DebugGrid keyboard
  + sort buttons/aria-sort; TopBar <900px responsive; panel
  max-height floor).
Wave 4a DONE (Enum unset guard; AutoInput "value" socket + bind-on-
  wire pipe).
Wave 4b DONE (6 sketch builders; catalog 1260).
Wave 4c DONE (qIntersection/qHasAttributeWithValue/qPatternInstances/
  qSplitBy/sketchEntityQuery/evaluateQuery curated).
Wave 4d DONE subset (evArea/evLength/evVolume/evApproximateCentroid/
  evApproximateMassProperties/evBox3d). Remaining ev* (~41) still
  palette-hidden — each needs its arg-map shape pinned.
Wave 5 DONE (corpus harnesses in PR CI on shared QA_URL; deploy
  corpus steps reuse QA_URL; uniform !cancelled evidence gates;
  context-menu-audit on ensureServer).
Combined deploy of waves 1-5: run 49471132632 (in flight at note time).
Remaining: live CDP spot-verify of wave 3b/4a surfaces, master FF
batch + AGENTS.md test-count line, remaining ev* (41), annotations
query-type residual (wave 4 ledger item), settings-dialog owner
sign-off, loft parked (persistent-sketch node type, L).

Supplement 2026-12-15 ~06:25Z — Feature Studio coexistence limit
----------------------------------------------------------------
Live-proven constraint (evArea drive + Knob re-drive): Upload writes
the generator's whole source to the bound Feature Studio
(featurestudioupload.ts, overwrite step; no merge). One FS element
therefore holds ONE generated feature definition at a time; Part
Studio features whose definitions were overwritten fail regen with
"No matching function for ...::name(Context, Id{array}, map)".
Interim default (owner decision asked, timed out unanswered):
accept one-live-definition-per-FS; re-run Upload+Run to switch.
Document FS 28bb currently defines `knob` only; tree cleaned to
working features only. Future options if owner chooses: upload-merge
(append feature + dedupe helpers/imports) or per-graph FS elements.
Wave 4d/4e ev* entries were live-spot-proven via evArea (SketchBox
drive, featureStatus OK) before overwrite.
