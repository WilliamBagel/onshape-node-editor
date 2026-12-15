# QA coverage audit — test / corpus / deploy harnesses

Repo: `onshape-node-editor/.worktrees/harness-audit` @ `74df1d7` (read-only; no suites run, counts are grep-based `it`/`test(` occurrences).
Sources: `qa/fixtures/*.json` (12), `qa/harness/*-check.mjs` (22) + `explorer/ui-verify/tasks/report`, `package.json` `qa:*` (24 scripts), `.github/workflows/{ci,deploy-production,explore-dashboard}.yml`, `src/**/__tests__` (121 files: 97 unit + 24 `test-utils`), `qa/cdp/*.py` (3).

## P0 — gating mismatches (regression can merge/deploy green)

### P0-1 · PR CI never runs the proven-live corpus harnesses — S
- Deploy-only steps: `qa:testcubechamfer` (deploy:156-159), `qa:pattern-graph` (161-165), `qa:golfball/knob/flange/dice/spring/hole` (166-188), `qa:drag-create` (190-193). None appear in `ci.yml` `ui-qa` job (ci:145-208 runs only node-chrome/context-copy/context-menu-audit/keyboard/math-field/search-menus/util-graph/feature-panel/default-graph/collapsed-grid/docs-nav/build-validation + advisory defects).
- Mitigation is partial: the same fixtures are unit-tested in `pnpm test` (both workflows), so load/codegen/round-trip regressions fail PRs — but the browser `loadGraph`+`studioEvents.build()` path (`qa/harness/golfball-check.mjs:34ff` pattern) is deploy-only. A browser-only breakage is discovered on the master push that publishes it.
- Fix: copy the 9 steps into `ci.yml:ui-qa` (they already share `QA_URL=5173` server setup at ci:127-143). Effort S (copy-paste), cost is Actions minutes — see P1-3.

### P0-2 · Deploy gate semantics change mid-job (`!cancelled()` from pattern onward) — S
- `deploy-production.yml:161-188`: pattern + all six corpus steps carry `if: ${{ !cancelled() }}`; every step before (111-159) and after (190-213) uses the default `success()` gate. One failure in e.g. node-chrome silently *skips* testcubechamfer/drag-create/docs-nav/build-validation but *runs* golfball→hole. The publish decision is unaffected (any failed step still fails the job), but the step list a reader sees is not the list that ran — failures look like passes in the UI summary.
- Also inconsistent naming in the same block: `Testcubechamfer fixture check` / `Pattern graph check` (156,161) vs `QA golfball` … `QA hole` (166-188), and the six corpus steps are the only ones without `QA_URL` env — each boots its own vite on 5248-5253 (`golfball-check.mjs:23`, `knob:5249`, `flange:5250`, `dice:5251`, `hole:5252`, `spring:5253`) instead of reusing the shared :5173 server started at deploy:93-109. Six sequential vite boots per deploy for no reason; `ensureServer` would reuse `QA_URL` if it were set (`qa/harness/lib/dev-server.mjs:156-165`).
- Fix: uniform step names (`QA <fixture> fixture check`), uniform `QA_URL` env, drop or apply `!cancelled()` uniformly (prefer: only defects stays advisory). Effort S.

### P0-3 · `qa:context-menu-audit` ignores `QA_URL` and the shared-server contract — M
- The only harness not using `lib/dev-server.mjs`: it reads `CONTEXT_MENU_AUDIT_URL` (`context-menu-audit.mjs:34`), spawns `node_modules/vite/bin/vite.js` with `cwd: process.cwd()` (`:67-75`), and hand-rolls `fuser -k` (`:92-95`). Both workflows set `QA_URL=…5173` on its step (ci:155-158, deploy:121-124) — an env var the script never reads, so the shared server is wasted and a second vite boots on :5241.
- Worse, `process.cwd()`-relative spawn can serve a *different checkout* than `lib/dev-server.mjs`'s `REPO_ROOT` guard (`dev-server.mjs:39,171`) exists to prevent — the exact false-green class in `qa/coverage-matrix.md` F5. It also cannot be pointed at an external server in CI without inventing a second env var.
- Fix: migrate to `ensureServer({port:5241})` like the other 19 harnesses; delete hand-rolled spawn/reachable. Effort M (761-line file, but server block is ~60 lines).

### P0-4 · Port 5237 collision blocks any parallel harness execution — S
- `qa/harness/keyboard-check.mjs:33` and `qa/harness/drag-create-check.mjs:18` both call `ensureServer({ port: 5237 })`. `ensureServer` reclaims the port with `fuser -k` before every boot (`dev-server.mjs:126-130,167`), so running the two concurrently (locally or in a matrix job) kills the other's server mid-run. Every other harness has a unique port (5212-5253), so this one duplicate is the blocker for the "run harnesses in parallel jobs" CI plan.
- Fix: renumber one (e.g. drag-create → 5238, free). Effort S.

## P1 — coverage holes

### P1-1 · Fixture without browser harness — S/M
Fixture ↔ coverage matrix (12 fixtures):

| fixture | unit test | browser harness | in ci.yml | in deploy |
|---|---|---|---|---|
| testcubechamfer-graph.json (5n) | `testcubechamfer-fixture.test.ts` | `testcubechamfer-check.mjs` | — | ✓ |
| pattern-graph.json (5n) | `fixture-graphs.test.ts:24-38` | `pattern-graph-check.mjs` | — | ✓ |
| transform-graph.json (7n) | `fixture-graphs.test.ts:39-50` | — | — | — |
| math-graph.json (4n) | `fixture-graphs.test.ts:51-57` | — (math-field builds its own) | — | — |
| enum-graph.json (5n) | `fixture-graphs.test.ts:58-66,105-117` | — | — | — |
| sketch-rectangle-graph.json (13n) | `sketch-graph.test.ts:141` | **none** | — | — |
| golfball (11n) / knob (91n) / flange (21n) / dice (61n) / spring (21n) / hole (21n) | `<name>-graph.test.ts` (+ knob split bore/disc/teeth) | `<name>-check.mjs` ×6 | — | ✓ (`!cancelled`) |

- `sketch-rectangle` is in the proven-live corpus list given for this audit yet has **no `qa:` script, no harness, no workflow step** — only the 2-`it` unit test. A browser load/build regression for sketch entities ships silently. Fix: clone `golfball-check.mjs` (same shape, ~100 lines) + script + step in both workflows. Effort S.
- `transform/math/enum` are unit-only by design (`fixture-graphs.test.ts` asserts codegen fragments + round-trip). Acceptable, but `opTransform`+vector literals and Enum→`qCreatedBy` are exactly the paths that broke live before (see golfball header, #104) — a browser harness each is M total; lower priority than sketch-rectangle.
- **Loft (parked, persistence wall):** no fixture file exists. `src/app/rete/__tests__/loft-probe.test.ts` builds the graph in code, asserts the `sheetProfilesArray` member-map shape, then writes `/tmp/loft-v4.json` + `/tmp/loft-source.fs` (side-effecting test, misleading log "WROTE /tmp/loft-v1.json"). No harness, no live proof — correctly parked, but the probe should not write to `/tmp` in CI and the corpus docs should say loft = unit-probe-only. Effort S (cleanup), L (real fix is the persistence wall, out of scope).

### P1-2 · Unit-test thin spots on codegen paths — M/L
Well covered: `partstudiofeature` (47 `it`), `featurestudioupload` (32), `valuetypes` (30), `expressioncodegen` (19), `evalfeaturescript` (21), `featurestudiogenerator` (10, 110-line generator — adequate), `graph-codegen` via `graph-codegen.test.ts` (10) + `codegen-regressions.test.ts` (6) against a 903-line `graph-codegen.ts`. Thin/absent:

| path | state | risk |
|---|---|---|
| `onshape-utils/bttypetools.ts` (`btTypeToFeaturescriptType`, `getSpecFromFeatureSpec`, `evaluateVisibilityCondition`) | no dedicated test; imported by `parameterarray.test.ts`, `spec-to-featurescript.test.ts` (only 2 `it` total), `array-of-maps.test.ts` | every BT param type maps here; visibility-condition evaluation (`:5`) has no direct test at all |
| `mathexpr/{lexer,typecheck,emitter,units,functions}.ts` | no direct tests; covered indirectly via `mathexpr.test.ts` (9 `it`) + `latex-parse.test.ts` (3 `it` for a 700-line file) | unit-suffix suggestions (`units.ts:101`), typecheck inference, FeatureScript emission formatting are single-harness-covered |
| `rete/nodes/{definefeaturenode,outputfeaturenode,functionnode,framenode,groupboundarynode,groupinstancenode,utilitystatementnode}.ts` | no dedicated test files; covered via precondition tests, `functionnode-serialization`, `utility-nodes`, `groups.test.ts` | new #100 annotation paths (UIHint/`valueTypeToBtType` in definefeaturenode:46-60) ride on `define-feature-precondition-*` only |
| `rete/serialization/graph-serializer.ts` (`deserializeGraphText`/`applyGraph`/`serializeGraph`) | no direct test file; `frames`/`graph-order`/`malformed-documents` (5 `it`, 58 lines) + fixture round-trips | malformed-document error messages and sanitize paths are the save/load front door |
| `onshape-utils/{documentinfo,nodestore}.ts`, `onshape-types-utils/unitutil.ts`, `rete/{enum-literals,wire-color,perf,customconnectionplugin}.ts`, `modified-rete/{areasnap,fixselector,improvedzoom}.ts`, `inputoutput/onshapeoutput.ts` | zero test references (grep) | mostly small, but `nodestore`/`documentinfo` touch persistence |
| `src/server/{config,getfile,oauth,oauthsignin,refresh,index}.ts` | no tests; only `api/handlers/security/body-limits.test.ts` | OAuth/refresh/config are deploy-path code with no safety net |
| `common/{onshapeapi,oauth,urlapi,baseapp}.ts` | no unit tests (only `test-utils/fake-onshape-api.ts` double) | API client retry/thumbnail logic (`onshapeapi.ts:411ff`) untested |

Effort: bttypetools + mathexpr-typecheck/emitter tables M; server config/oauth M; the zero-ref tail S each but low value individually.

### P1-3 · UI (jsdom) coverage gaps — M
`test:ui` = `src/app/test-utils/__tests__/**` only (24 files, ~149 `it`); mounted-component coverage by SFC:

- **No UI test at all:** `components/BottomBar.vue`, `components/LogPanel.vue`, `components/SettingsDialog.vue` (its *logic* `ui/editorSettings.ts` has 29 `it` in the node suite — the SFC mount/focus-trap path is untested), `components/ResizeHandle.vue`, `components/tooltip/{ToolTip.vue,useTooltip.ts,TooltipDirective.ts}`, `rete/connection-snapping/SnappingSocket.vue`.
- **Controls with no UI test** (only indirect via FeatureConfigPanel/OnshapeControl harnesses): `customization/controls/{Boolean,Enum,Id,MapValue,Number,Quantity,String,Vector}Control.vue` — 8 of 10 controls. `ParameterArrayControl` and `QueryListControl` fare better (array-of-maps.ui, feature-config-panel.ui). These are the actual parameter-editing surface; a broken Enum/Quantity control passes unit tests and fails live.
- **Logic-tested but never mounted:** `AppDialog.vue` (`ui/dialog.test.ts` tests `ui/dialog.ts` in node suite), `DebugGrid.vue` (22 `it` on `ui/debuggrid.ts` logic).
- Naming trap (S to fix, worth it): files under `src/app/ui/__tests__/`, `src/app/docs/__tests__/documentation.test.ts` run in the *node* suite (`vitest.config.ts` include `src/**/__tests__/**`, exclude only `test-utils/**`), while `test-utils/__tests__/{define-feature-params,frame-connection,harness}.test.ts` run *only* under `test:ui` despite lacking the `.ui.` suffix. A contributor adding `*.ui.test.ts` outside `test-utils/` gets node-env and confusing failures.

### P1-4 · Flaky/slow risks; parallelism prerequisites — M
- **Fixed sleeps everywhere:** `waitForTimeout`/`sleep` counts — context-menu-audit 72, explorer 57, math-field 45, keyboard 41, search-menus 38. Corpus harnesses use `goto(waitUntil:'networkidle')` + fixed 800-1000ms settles (e.g. `golfball-check.mjs:41-57`). `networkidle` on a vite dev server is a classic flake source. No `it.skip`/retry markers exist in the suite (grep clean) — flake would present as first-run failure, not a known quarantine list.
- **Serial by construction:** deploy runs ~22 harness steps sequentially in one job with **no `timeout-minutes`** (GitHub default 360m); ci `ui-qa` has `timeout-minutes: 20` (ci:104) which the added corpus steps (P0-1) will pressure. `check` job is likewise one serial job (ci:62-96: type-check → style → unit → ui → dashboard smoke → both builds). Splitting into parallel jobs is blocked by: P0-4 port collision, P0-3's cwd-relative spawn, and per-harness `ensureServer` `fuser -k` port reclamation (fine serially, hostile in parallel on one machine — but parallel *jobs* are separate runners, so mainly P0-3/P0-4 matter).
- **Vitest isolation:** neither `vitest.config.ts` nor `vitest.ui.config.ts` sets `pool`/`isolate`/`fileParallelism` — defaults apply (isolated workers). If the CI plan proposes `isolate:false`, audit first: module singletons `cachedSpecResolver`/`defaultCatalog` (imported by nearly every rete test), console spy installed in `fixture-graphs.test.ts:69-74` (restored in `afterAll` — a leak would poison neighbours), `resetMathRendererForTests` exists precisely because the math-renderer cache is global (`math-renderer.ts:102`), and `loft-probe` writes shared `/tmp` paths. `isolate:false` without a leak pass trades correctness for speed invisibly. Effort M (audit) before any config change.
- **Chrome discovery:** 20+ harnesses hardcode `executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable'` (e.g. `golfball-check.mjs:40`); only `ui-verify.mjs` probes multiple paths. Works on GH ubuntu + this machine, breaks anywhere else. Centralise in `lib/` — S.
- **Pillow installed-but-unused in deploy:** `deploy-production.yml:90` installs Pillow "for screenshot annotations", but the only consumer is `explorer.mjs:822` (`annotate-ui-shots.py`), which deploy no longer runs (moved to manual `explore-dashboard.yml`, deploy:215-218 comment). Dead step every deploy — S to remove.
- Stale comment: `vitest.config.ts:21` claims "the node suite stays at 561 tests"; grep counts ~946 `it/test(` across 97 unit files (incl. `it.each` at `bn-geometry`/`pattern-nodeable`). Update or delete the number.

### P1-5 · CDP e2e (`qa/cdp/`) is manual-only and single-graph — L (by nature)
- `qa/cdp/{brave_cdp.py,inject_local_bundle.py,l4_run_check.py}`: no `package.json` script, no workflow step, referenced only by `docs/proofs/cdp-e2e-process.md` and `AIREADME.md:12`. Requires the owner's already-signed-in Brave on :9224, single-driver rule (`brave_cdp.py:14-16`).
- `l4_run_check.py` asserts Build→Upload→Run log lines for **one** graph (env `GRAPH_JSON`, default none; docstring example is testcubechamfer only). The proven-live corpus (knob/golfball/dice/flange/spring/hole) has **zero live-Onshape runs** scripted — all live proof is local Playwright + designer-run CDP sessions recorded in docs. Loft cannot be CDP-verified until the persistence wall is fixed.
- `inject_local_bundle.py` is a dev convenience (Fetch interception serving local `dist/`), not a test — fine, but it lives in `qa/cdp/` next to the one real scenario, inviting confusion.
- `qa/harness/ui-verify.mjs` (`verify:ui`) is a second, raw-CDP harness duplicating Playwright coverage, in no workflow, with a stale header (`scripts/ui-verify.mjs`, `node scripts/...`). Either wire it into the manual workflow or fold its unique checks (computed contrast/layout) into Playwright harnesses and delete. Effort M to fold, S to document as manual-only.
- Realistic ceiling: parametrise `l4_run_check.py` over the 8-fixture corpus and run it manually pre-release (scripted checklist in `docs/proofs/`). Full CI CDP is impossible without an Onshape test account — don't promise it. Effort M for parametrisation, L for any account automation.

## P2 — hygiene

- **Orphaned scripts:** `verify:ui`, `qa:report`, `qa:review` in `package.json` appear in no workflow (reporting/manual tools — say so in `qa/README.md` or accept). `qa/harness/tasks.smoke.mjs` has no script and no workflow; `tasks.mjs` is explorer's library (imported, not standalone) — only `qa/README.md:10` mentions them. Effort S (document) / S (delete smoke or wire it).
- **`qa/coverage-matrix.md` is stale:** baseline `6fc5f6c` 2026-11-11; it predates the corpus harnesses, pattern/testcubechamfer split, and the deploy `!cancelled()` block, and its §1 table claims ports/states that have since changed (e.g. context-menu-audit now *is* in both workflows but still own-port). Regenerate from the workflows + `package.json` mechanically — a 20-line script could assert matrix↔workflow agreement in CI. Effort M.
- **`known-defects.json` is clean** (`defects: []`, six struck/fixed entries) — the stale-entry failure mode in `lib/report.mjs` is working as designed; no action.
- **Weak unit files (1-2 `it`):** `nested-map` (1), `golfball-multi` (1), `knob-bore`/`knob-disc` (1 each), `qbool-repro` (1, a named repro — fine), `wait-paint-frames` (1 `it` + `it.each`? 26 lines), `array-of-maps.ui` (1), `palette-display.ui` (1). Most are fixture-shaped (one `it` runs a whole graph — breadth over depth, acceptable); `nested-map` and `palette-display.ui` are the thinnest relative to their surface. Effort S each.
- **Harness-without-fixture is fine:** node-chrome/keyboard/math-field/search-menus/feature-panel/docs-nav/util-graph/collapsed-grid/context-copy drive the default graph or build graphs in-page — not a gap, just don't expect fixture names there.
- **`assertOwnServer` split:** 4 harnesses (build-validation:37, collapsed-grid:36, context-copy:30, util-graph) keep private boot logic + `assertOwnServer` instead of `ensureServer`. They work with the shared :5173 server, but each carries its own spawn/stop code — consolidate when next touched (context-menu-audit, P0-3, is the worst instance). Effort M total.

## Suggested order
1. P0-4 (port renumber, S) + P0-2 (deploy step hygiene, S) — unblock parallelism.
2. P0-1 (corpus steps into ci.yml, S) + P1-1 sketch-rectangle harness (S) — close the proven-live blind spots.
3. P0-3 (context-menu-audit → ensureServer, M) — removes the last cwd-relative server.
4. Then P1-3 controls, P1-2 bttypetools/mathexpr tables, P1-5 CDP parametrisation, as capacity allows.
