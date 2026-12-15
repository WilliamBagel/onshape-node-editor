# Deferred / Parked / Known-Issue Ledger — onshape-node-editor

- Repo worktree: `…/onshape-node-editor/.worktrees/harness-audit` @ `74df1d7` (verified `git rev-parse --short HEAD`; clean tree asserted by checkpoint, not re-checked dirty beyond log)
- Sources: `gh issue list --state all/open` (13 OPEN, 68 CLOSED in first 100), issue bodies for all 13 open, `grep TODO|FIXME|HACK|XXX|deferred|parked` over `src/ qa/ docs/`, checkpoint tail (`~/.hermes/progress/onshape-node-editor-audit-dec10/checkpoint.md`, 1598 lines), plan at **`docs/blender-node-library-plan.md`** (task said `docs/plans/…` — that path does not exist).
- Every OPEN issue below was re-verified against code at `74df1d7`. Headline: **11 of 13 GitHub-open issues are substantially implemented in code** — GitHub state is stale, not the code. No P0 code blocker remains for the end-to-end loop (full corpus live-passed 2026-12-14 except loft, checkpoint ~18:33).

Effort: S ≤½ day, M 1–3 days, L >3 days. Type: T = purely technical, O = owner decision/presence needed.

---

## P1 — real, do next

| # | Item | What / evidence | Blocked by | Type | Effort |
|---|------|-----------------|------------|------|--------|
| 1 | **#88 formal evidence filing** (residual of P0 issue) | Loop is live-proven (proven-state note `docs/proofs/p0-live-session.md` appended commit `7208b9a`; Dec-14 checkpoint: knob/hole/golfball/dice/flange/spring/sketch-rectangle drive+featlist OK, full corpus re-verified ~18:33, update-in-place proven 17:57). BUT `docs/proofs/live-sessions/` does not exist, template steps still unticked, no evidence note on the issue (criterion 5). | Owner-present sign-off session (or owner accepting checkpoint drives as evidence) | O | S |
| 2 | **Loft (corpus #6) PARKED** | Checkpoint 2026-12-14 ~23:05 definitive verdict: UI loft with persistent-sketch profiles commits clean; all generator variants fail at commit (`featureStatus=ERROR`) — in-feature `qSketchRegion` profiles cannot serialize to persistent BTM queries; eval clean, persistence not. Earlier fixes landed (`dd5bf50`, `4183d0d`). | Building a persistent Sketch-feature node type (large); kernel persistence semantics | O+T (build large vs accept unsupported) | L |
| 3 | **#96 residual: oauth/refresh error-body echo** | 3 of 4 residuals DONE at HEAD: `SERVER_BASE_URL` fail-fast (`src/server/oauthsignin.ts:64`, tests `handlers.test.ts:134`), `CLIENT_URL` validation (`src/server/security.ts:448ff`, `refresh.ts:51`, tests `security.test.ts:101-117`), zip dotfile refusal (`scripts/deployServer.cjs:53-62`). RESIDUAL: `src/server/oauth.ts` (~L100) and `refresh.ts` return `JSON.stringify(json)` + upstream status for any status — non-2xx error bodies echoed, contradicting never-echo rule applied in `api.ts:90`/`getfile.ts:92`. No test covers it. | Verify live Azure env first (issue's own note) so OAuth doesn't break | T (after env check) | S |
| 4 | **Master/deploy lag** | `origin/master` = `453864c`; HEAD `74df1d7` is 4 commits ahead (`597e8af`, `808663c`, `9ef39c8`, `74df1d7` — incl. the whole #100 annotation feature). Checkpoint ~23:00: previous sync FF'd to `453864c` + deploy/CodeQL success; this batch not yet synced. | Routine sync/deploy (owner go has been standing: "do what you think is best", checkpoint ~19:15) | T | S |
| 5 | **#100 residual: query-type annotation** | Majority DONE at HEAD (`74df1d7`/`9ef39c8`): `UIHint` annotation + query `Filter` annotation implemented, validated, emitted (`definefeaturenode.ts:113-483`), controls in `FeatureConfigPanel.vue:234-246`, tests added. No `queryType` handling found anywhere in `definefeaturenode.ts`/`FeatureConfigPanel.vue` — issue named "query type" first. May be subsumed by param `valueType=Query*` (`catalog/typemap.ts:79`), needs spec audit to confirm a distinct annotation exists. | Audit of vendored `BTParameterSpecQuery` fields | T | S (audit) / M (if real field) |

## P2 — deferred, schedulable

| # | Item | What / evidence | Blocked by | Type | Effort |
|---|------|-----------------|------------|------|--------|
| 6 | **Wave 4 publish: `blender.fs` library studio** | Phase-0 inline helpers shipped and live (`bn*` in `utility-overrides.ts`, e.g. `bnPow:107`, `bnAxisAngleToTransform:325`, sketch builders `:445-580`). Grey-out half of Wave 4 DONE (`BN_BLOCKED`, below). Publishing to a public versioned library studio + import-line cutover not built — plan `docs/blender-node-library-plan.md:240-270`; checkpoint repeatedly "Wave 4 publish (owner-present)". Public-vs-private already decided 2026-12-13 (owner: don't do private). | Owner-present live round-trip: create/bind library doc, version pin refresh proof | O+T | L |
| 7 | **6 greyed-out bn features** | `utility-overrides.ts:605-640` `BN_BLOCKED`: `bnEulerToQuaternion`, `bnQuaternionToEuler` (no std quaternion type/Euler fns, probed 2026-12-13), `bnResampleCurve`, `bnSubdivideCurve`, `bnReverseCurve`, `bnTrimCurve` (no std ops; bspline surgery research-grade). Palette shows disabled with reason (`catalog-node-factory.ts:362`, `NodePalette.vue:230`). | Absence in Onshape std library; hand-rolled helper math + live numeric probe for Euler convention | T (research) | M each / L total |
| 8 | **`inArray` parameter-visibility (#26 tail)** | `bttypetools.ts:45-53`: in-array visibility condition `console.warn('inArray === true not implemented')`, returns `null` (param stays visible). Issue #26 is CLOSED (array specs shipped) but this seam remains, with no test (`grep inArray __tests__` empty). | Per-item evaluation context — top-level pass holds one value per parameterId | T | M |
| 9 | **#103 residual: ambiguous-name UX** | Core DONE (below). Deliberate guardrail: `adoptSoleClaimant` (`graphidentity.ts:193`) refuses when 2+ claimants — user must hand-rename. Issue's optional "picker defaulting to most-recently-modified" suggestion not built. | None (design choice already made) | T | S–M |
| 10 | **Stale counts/docs batch** | `AGENTS.md:26` says "1043 tests / 96 files"; checkpoint ~21:40 already recorded 1047/97 and patch "BLOCKED by approval gate (owner OK needed)" — HEAD may be past even that (unverified, tests not run this audit). `docs/blender-node-library-plan.md:3-14` header still claims "no code in this plan is implemented yet (verified 2026-12-13: no bn* wrappers)" and "library waves remain unbuilt" — false at HEAD (Waves 1–3b shipped, corpus live-passed). `docs/style-audit.md:5` header "39 deferred (owned by #9/#26)" is superseded by its own line 204 (0 deferred on HEAD `193281b`); #9 and #26 are both CLOSED. | Owner OK for AGENTS patch per checkpoint | T (+O for AGENTS line) | S |

## P3 — minor / research

| # | Item | Evidence | Type | Effort |
|---|------|----------|------|--------|
| 11 | Golfball in-graph parametric dimple count D; ~300-dimple live perf untested | Plan corpus #1: Fibonacci-literal placements proven (12), count-inside-graph remains D (templates are scaffolding); live L4 at scale pending | T (research) | M–L |
| 12 | Palette Escape-close unverified | Checkpoint ~19:15: "Palette Escape-close via synthetic events unreliable (still open after dispatch) — minor" — harness-quirk vs product undecided | T | S (probe) |
| 13 | MathLive long-formula h-scroll clips caret at end | Checkpoint ~21:40 KNOWN MINOR, native widget behaviour | T/upstream | S (workaround only) |
| 14 | `featurestudiogenerator.ts:23` stray `(TODO)` in doc comment | Only TODO/FIXME/HACK/XXX hit in `src/`+`qa/` (grep clean otherwise; other hits are tests asserting no-TODO and "parked pointer" harness prose) | T | S (trivial) |

## REFUTED as open — implemented at `74df1d7`, GitHub issue still OPEN (close or comment)

| Issue | Claim | Evidence at HEAD |
|-------|-------|------------------|
| #87 dead `refreshtoken()` + dead UserInfo write | Remove traps | `grep refreshtoken|processUserInfo|UserInfo|getUserSettings|setUserSettings src/ qa/` → **zero hits**; `userinfo.ts` deleted |
| #90 delete `processUserInfo` read path | Dead startup path | Same grep zero; `src/app/onshape-utils/userinfo.ts` absent. (AIREADME header itself records "#87/#90 landed after the earlier 075ab6a verification") |
| #93 AIREADME UserInfo claims stale | Docs-only fix | `grep UserInfo\|UserSettings AIREADME.md` → zero; header re-stamped (`4625426` for #93 lines, re-verified `a8f80f1` 2026-12-13) |
| #86 docs truth reset | README/AIREADME/DR-005 | `README.md` now real intro + pnpm setup (no Vite boilerplate); `docs/design-rules.md:72` DR-005 premise corrected (`.gitattributes` present) |
| #91 proofs template/checklist | `docs/proofs/` prep | `docs/proofs/README.md` + `p0-live-session.md` exist (Dec-05), incl. Step 5 nested-group check (`p0-live-session.md:154`). Only the *filled session copy* is missing → that's #88 residual #1 above |
| #92 persist inserted-feature identity | Prereq for #89 | `InsertedFeatureSettings` browser-storage store (`partstudiofeature.ts:152-188`), wired in `app.ts:106`; recorded only on successful add (`partstudiofeature.ts:926-936`), keyed `did\|eid\|featureType`+`definingEid` |
| #89 Re-Run update-in-place | Decide + implement | Implemented: update path `partstudiofeature.ts:800-836` (`buildUpdateFeatureRequest:498`, `updated:true`), failed update falls back to add with log line (`:832`). Live-proven Dec-14: knob "Updated knob FyApBe79DuzhZH1_0", hole updated (checkpoint ~17:57–18:00) |
| #101 auto operation IDs + Id outputs | cube→edges→chamfer chains | `CustomFeatureNode` Id output echoing exact passed id (`customfeaturenode.ts:114-130`); deterministic auto-IDs in `graph-codegen.ts:504-539` (`autoIds` editor preference, `editorbase.ts:871`); manual-mode duplicate `_0` now loud error (`graph-codegen.ts:525`) |
| #102 Enum literal controls for FunctionNode | entityType BODY→EDGE w/o wiring | Enum-typed FunctionNode inputs get editable `EnumControl` seeded from `defaultLiteral` (`functionnode.ts:180-200`); qCreatedBy/qOwnedByBody curated with `EntityType.BODY` defaults (`utility-overrides.ts:777-836`) |
| #103 adopt-by-name graph elements | Stop minting duplicates per save | `adoptSoleClaimant` sole-claimant rule (`graphidentity.ts:185-211`), adopt-before-create in `ensureGraph` (`graphidentity.ts:307ff`), `app.ts:257-259`, `App.vue:359,394` (#103 comments). Residual ambiguity UX = P2 #9 |
| #100 annotations (majority) | UIHint + Filter | Shipped `74df1d7`/`9ef39c8` (see P1 #5 for query-type residual) |
| #96 hardening (3 of 4) | See P1 #3 | Canonical base, CLIENT_URL validation, zip dotfile assertion all in code+tests; only error-echo residual remains |

## Non-issue deferred items checked

- **Known-defects registry: empty.** `qa/known-defects.json` → `"defects": []`, 6 historical `$fixed` entries (all 2026-11-11), 1 `$struck` (math-return-wire-drop, refuted stale on master `6fc5f6c`). Registry is fail-closed (`qa/harness/lib/report.mjs:30` throws if missing) — no silent-green parked defects. This corroborates closed #97.
- **Recently closed, spot-verified consistent:** #104 (wired-query assembly collapse — plan corpus #1 update confirms post-order-flatten fix + golfball live OK), #97/#98/#99/#94/#95 (checkpoint shows corresponding merges/deploys Dec-13/14). Not re-audited line-by-line.
- **Corpus status vs plan text:** plan sections calling knob/flange/loft "BLOCKED on primitives/sketch" are superseded — Wave 3b shipped (`bnSketch*`), spring live-proven (plan own update), flange codegen-pinned, full corpus live-passed Dec-14 except loft (#2 above). Plan body needs the header refresh in P2 #10, not rework.
- **TODO sweep:** exactly one real TODO in tree (`featurestudiogenerator.ts:23`, P3 #14); no FIXME/HACK/XXX in `src/ qa/ docs/` outside test negative-assertions.

## Bottom line

- Genuinely open work: items 1–5 (P1), 6–10 (P2), 11–14 (P3). Of these, owner-gated: #88 filing, loft build-vs-accept decision, Wave 4 publish session, AGENTS count patch.
- Bookkeeping debt is the largest single finding: **11 GitHub-open issues are done in code** (#87, #89, #90, #91, #92, #93, #86, #101, #102, #103-core, #100-majority; #96 3/4). Closing/commenting them with HEAD evidence is S effort and would leave the tracker showing only the real ledger above.
- No edits were made to the repo (read-only audit); this file is the only artifact.
