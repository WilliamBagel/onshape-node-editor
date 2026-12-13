# QA coverage matrix — feature → harness → CI step

Baseline: `master` @ `6fc5f6c`, verified 2026-11-11/12. Every claim below was
re-read from `package.json`, `.github/workflows/*.yml` and the harness sources,
and the harness defects were reproduced by running them (evidence table at the
end). Re-verify before quoting: the working tree churns between sessions.

Two questions this answers:

1. **Which CI step covers feature X?** — if a feature has no step, a regression
   in it is invisible to CI no matter how many harnesses exist.
2. **Can a green step be trusted?** — a harness that tests another checkout, or
   that ignores page errors, reports green for reasons unrelated to its subject.

## 1. Harness inventory

`server` = how the served app is resolved (see `qa/harness/lib/dev-server.mjs`):

- `ensureServer` — with `QA_URL` set, verifies the server serves **this**
  worktree and refuses otherwise; with it unset, reclaims the port and boots a
  dev server for this worktree.
- `assertOwnServer` — same verification for harnesses that keep their own boot
  logic.
- `own port` — boots/reclaims its own port and **ignores** `QA_URL`, so it
  cannot be pointed at another checkout at all.

| script | port | server | console + uncaught-error assertion | ci.yml | deploy-production.yml |
|---|---|---|---|---|---|
| `qa:node-chrome` | 5199 | `ensureServer` | yes (added) | yes | yes |
| `qa:context-copy` | 5231 | `assertOwnServer` | yes | yes | yes |
| `qa:context-menu-audit` | 5241 | own port (ignores `QA_URL`) | yes | **added** (was absent) | **added** |
| `qa:math-field` | 5232 | `assertOwnServer` | yes | yes | yes |
| `qa:search-menus` | 5245 | `ensureServer` (added) | yes (added) | yes | yes |
| `qa:util-graph` | 5243 | `assertOwnServer` (`QA_UTIL_URL`) | yes | yes | yes |
| `qa:feature-panel` | 5214 | `ensureServer` (added) | console yes; **uncaught added** | yes | yes |
| `qa:default-graph` | 5212 | `ensureServer` (added) | yes | yes | yes |
| `qa:collapsed-grid` | 5222 | `assertOwnServer` | yes (added) | yes | yes |
| `qa:docs-nav` | 5226 | `ensureServer` (added) | yes | yes | yes |
| `qa:build-validation` | 5221 | `assertOwnServer` | uncaught yes; **console added** | yes | yes |
| `qa:defect-checks` | 5173 | `ensureServer` (added) | yes (added, recorded as an issue) | yes (advisory) | yes (advisory) |
| `qa:keyboard` | 5237 | `ensureServer` | yes (`reporter.watch` + `assertClean`) | **added** (was absent) | **added** |
| `explore:ui` (explorer) | 5173 (`UI_URL`) | external | listeners recorded, **not asserted** (advisory by design) | yes | yes |
| `qa:report` / `qa:review` | — | — | reporting tools, no checks | — | — |
| `verify:ui` | — | CDP (not Playwright) | not asserted; not in CI | no | no |
| `test:ui` (jsdom suite, 21 files / 129 tests) | — | — | n/a | **added** (was absent) | **added** |

## 2. Feature coverage

| feature area | covered by | notes |
|---|---|---|
| context menu: layout, leaf insertion, clipboard | `qa:context-copy`, `qa:context-menu-audit` | the audit harness was written for this area and was the one CI never ran |
| node clipboard (copy/paste, ids, wires, frames, groups) | `qa:util-graph`, `qa:context-copy` | wiring here is built through `editor.addConnection` — see the masking note below |
| math node: field, types, propagation | `qa:math-field` (real pointer drag) | the only harness that wires math nodes by real drag |
| math node: type propagation edge cases | `qa:util-graph` (`math (via editor API)` labels) | API-driven, not interaction |
| groups, frames, group editor | `qa:util-graph`, `qa:feature-panel` | |
| documentation panel: nav, insets, Escape, geometry | `qa:docs-nav`, `qa:context-copy` | text **selectability** is a registered gap, see §4 |
| palettes/search: scroll, contrast, keyboard nav | `qa:search-menus` | |
| default graph shape | `qa:default-graph` | |
| build/validate FeatureScript path | `qa:build-validation` | |
| collapsed socket grid/geometry | `qa:collapsed-grid` | |
| node chrome (ports, labels, colours) | `qa:node-chrome` | |
| keyboard/focus, shortcut rebinding, aria | `qa:keyboard` | new; harness defects and product gaps below |
| interactive regression sweep of everything above | `pnpm test` (830) + `pnpm test:ui` (129) | the jsdom half was unenforced until this pass |
| engine/geometry/codegen units | `pnpm test` | |

## 3. Harness defects found and fixed (all reproduced by experiment)

| # | defect | evidence | fix |
|---|---|---|---|
| F1 | 129 jsdom UI tests never ran in CI: `pnpm test` uses `vitest.config.ts`, which excludes `src/app/test-utils/**` | F1 row in §5 | `test:ui` step added to both workflows |
| F2 | `qa:context-menu-audit` (165 checks, exits 1) registered in `package.json`, invoked by no workflow | §5 F2 | step added to both workflows |
| F3 | `qa:util-graph` drives all wiring through `editor.addConnection`, so a broken real drag is invisible to it | §5 F3 | labels prefixed `math (via editor API)`; header points at `qa:math-field` for drag coverage |
| F4 | four CI-gating harnesses asserted neither `console` nor `pageerror`; `feature-panel` missed uncaught exceptions; `build-validation` missed console errors | §5 F4 | `lib/health.mjs` `attachHealth()` wired into collapsed-grid, node-chrome, search-menus, feature-panel, defect-checks, build-validation |
| F5 | any harness honouring `QA_URL` would audit **another checkout** and report PASS for this one | §5 F5 | `ensureServer` / `assertOwnServer` verify the server's repo root via `/__qa-identity`, refuse anything else; `QA_ALLOW_UNVERIFIED=1` is the explicit override |
| F6 | `qa:search-menus` defaulted to `http://localhost:5199/` (wrong host, missing `/onshape-node-editor/` base) and booted no server, so the documented `pnpm qa:search-menus` died with an uncaught `ERR_CONNECTION_REFUSED`; `qa:docs-nav`, `qa:feature-panel`, `qa:default-graph`, `qa:node-chrome`, `qa:defect-checks` also demanded an external server | §5 F6 | all six resolve the server themselves and emit a diagnostic instead of a raw stack |

Not fixed, deliberately: `explore:ui`'s listeners are recorded but not asserted
(advisory by design), and `verify:ui` is a CDP dev tool that no workflow runs.

## 4. Product gaps found by this harness — fixed

`qa:keyboard` measured six product defects on `master` @ `6fc5f6c`. Each was
recorded in `qa/known-defects.json` and asserted through `reporter.defect()`
(prints `KNOWN`, fails the run the moment it starts passing), which is how the
fixes were confirmed: with the fixes in place the registry fired
`stale known-defect entry` for all twelve labels, so the entries were removed and
the run is green again at 38/38 with an empty registry.

| id | area | symptom on master | fix |
|---|---|---|---|
| `docs-text-not-selectable` | docs panel | `common.css` set `body { user-select: none }` and `.docs-body` never opted out, so a Range selection in the docs body was empty and could not be copied | reading panes (`.docs-body`, `.log-body`) opt back in |
| `backspace-does-not-delete` | keybindings | `Delete` deleted the selected node, `Backspace` did nothing (no `Backspace` reference anywhere in `src/app`) | `DELETE_KEYS` + a `matchCommand` fallback, unless a command is explicitly bound to that key; typing targets still never match |
| `escape-does-not-cancel-wire-drag` | wire drag UX | Escape left `pseudo-connection-active` on `main.rete` until mouse-up | an Escape keydown with a live pseudo connection calls `ConnectionPlugin.drop()`, which unmounts it, clears the flow and emits `connectiondrop` |
| `keycap-chips-ignore-rebinding` | settings | rebinding "Search actions" to Ctrl+K worked, but every chip still read F3 | the bindings read is now reactive state fed by `editorSettings.subscribe()`, the bottom bar takes a `searchShortcut` prop, and the palette header renders the live binding |
| `context-menu-category-no-haspopup` | context menu a11y | the "Math" category row never advertised its submenu | `aria-haspopup="menu"` on rows with subitems |
| `math-toggle-a11y` | math node a11y | collapse button was a glyph with a `title`: no label, no `aria-expanded`, no focus ring | `aria-label`, `aria-expanded`, `data-testid` and a `:focus-visible` 2px ring |

`qa:keyboard` also records 10 `[Vue warn]: Missing required prop: "width"/"height"`
warnings for `MathExpressionNodeView` (rete-vue-plugin never passes them). They
are ignored by that harness's `assertClean` and left as a code smell to fix at
the source rather than registered as a defect.

## 5. Evidence

Each experiment was run against `master` @ `6fc5f6c` in a worktree, then reverted.

| # | command | before | after |
|---|---|---|---|
| F1 | `pnpm test` vs `pnpm test:ui`; grep both workflows for `test:ui` | 830 tests ran under `pnpm test`; 129 jsdom tests only under `test:ui`; no workflow ran it | step added |
| F2 | grep `package.json` scripts against both workflows | `qa:context-menu-audit` in no workflow | step added |
| F3 | remove the two `@pointerdown="lockTranslate"` bindings in `MathExpressionNodeView.vue` (breaks the real drag), then run both harnesses | `qa:math-field` FAIL 11 checks; `qa:util-graph` **OK 29/29** | labels now say `(via editor API)` |
| F4 | inject `console.error("HARNESS-PROBE…")` into `main.ts` | `qa:collapsed-grid` printed **COLLAPSED-GRID PASS**; control `qa:util-graph` FAIL 27/29 | collapsed-grid FAIL, exit 1 (`health: no console errors`) |
| F5 | break the math drag in the worktree, start a dev server from the **main checkout**, `QA_URL=<main> pnpm qa:math-field` | **MATH-FIELD PASS** 50/50, `failed: []` | refused, exit 1: *"serving a different checkout … not this worktree"* (also verified with a synthetic server answering `/__qa-identity` with a foreign root, and the positive path: own server → `identity: own`, exit 0) |
| F6 | `pnpm qa:search-menus` with no server running | uncaught `page.goto: net::ERR_CONNECTION_REFUSED`, exit 1 | boots its own server: **61/61 checks passed** |
| — | staleness guard: force a registered label to pass | — | exit 1, *"known defect … no longer reproduces; remove it from qa/known-defects.json"*; restored → exit 0, 26/38, 12 `KNOWN` |

Gates after the changes: `pnpm test` 830/830, `pnpm test:ui` 129/129,
`pnpm type-check:gate` 0 errors, `pnpm style-check` 0 violations, `pnpm
audit:gate` pass.

## 6. Rules for a new harness

1. Resolve the app through `ensureServer()` (or `assertOwnServer()` if you need
   your own boot logic). Never read `QA_URL` yourself.
2. Assert page health — `reporter.watch(page)` + `reporter.assertClean()`, or
   `attachHealth(page).report(check)` in a legacy harness. Attach before the
   first navigation.
3. Drive the UI with real input. If a check can only be written against
   `window.editor`, say so in the label: an API-driven check is not coverage of
   the interaction.
4. Register a known product gap in `qa/known-defects.json` and call
   `reporter.defect(label, …)` for it — never `check()` a gap you expect to fail,
   and never widen an assertion to make it pass.
5. Wire the script into **both** `.github/workflows/ci.yml` and
   `.github/workflows/deploy-production.yml`; a harness CI does not run is a
   harness that does not exist.
