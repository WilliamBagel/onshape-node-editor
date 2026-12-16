# AIREADME

Written by AI agents, for AI agents. Human-facing setup docs are in
`docs/extension-setup.md` (issue #19); this file is the working map.

Verified at `4625426` on 2026-12-05 for the #93 lines by search/grep probes
plus gate runs (`pnpm test`, `pnpm run type-check:gate`,
`pnpm run style-check`) in the same tree; #87/#90 landed after the earlier
`075ab6a` verification. Re-verified at `a8f80f1` on 2026-12-13 for test
counts, the CI-1 dashboard workflow move, drag-create gestures, Enum
parameter editing, load-time spec-provenance restoration, and the local
CDP bundle injector (`qa/cdp/inject_local_bundle.py`). Re-verify whenever
the live/dead/absent picture changes; any claim here that contradicts the
code should be treated as stale.

## What this project is

An Onshape app extension (runs in an iframe inside Onshape) for editing a node
graph and compiling it to FeatureScript. Long-term shape: build graph -> write
FeatureScript into a Feature Studio -> insert the resulting custom feature into
a Part Studio -> inspect values while authoring.

Client: Vue 3 + Rete v2 (TypeScript, Vite). Server: Azure Web App (`src/server/`) that
does OAuth token exchange/refresh, a file fetcher, serves the frontend statics
(`staticApp.ts`), and a wildcard proxy to the
Onshape REST API. It is a plain Node HTTP server, not Azure Functions.

## State of truth

- `docs/design-rules.md` — conventions that are not optional (read DR-001
  before touching anything selection-related, DR-007 before touching node
  stacking).
- `docs/graph-schema.md` — saved-graph document contract: schema **v2**, and
  `nodeOrder` (bottom-most first) is the persisted node paint order (DR-007).
- GitHub issues — the backlog. `priority/p0` are the only ones that matter
  until the first end-to-end loop exists. `gh issue list --label priority/p0`.
- `tmp/HANDOFF.md` — the operational handoff for whoever picks this up next,
  including the local cleanup work that is deliberately NOT filed as issues.
- `tmp/ROADMAP.md` — phase ordering and dependency notes.
- `tmp/AGENT-TASKS.md` — per-issue completion criteria, verification ladder and
  final pre-close checklist. Use it to decide whether an issue is actually done.
- `tmp/HANDOFF-ORCHESTRATOR.md` — kanban orchestration plan: pre-work, wave-1
  cards with per-card model pins, and the verification protocol.
- `tmp/` is intentionally untracked scratch. Do not commit it.

## Local pre-work (done in the working tree, before the issue backlog)

Recorded 2026-10-23, at `6e018aa` + the pre-work commits below.

- **Toolchain.** `pnpm install` needs `CI=true` (or
  `confirmModulesPurge=false`): `node_modules/` existed as 34 mostly-empty
  directories and pnpm refuses to purge a modules dir without a TTY
  (`ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`). After that: 16,641 files,
  `pnpm run build:app` and `pnpm run build:server` both exit 0.
- **Line endings.** HEAD already stored every text file as LF; the "118 modified
  files" were *worktree* CRLF vs *index* LF, which is why
  `git diff --ignore-cr-at-eol` was empty for all of them and why the
  normalization commit contains only `.gitattributes`. The working tree was then
  re-materialized from the index; there are 0 CRLF files among tracked paths.
- **Lockfiles.** The stray root `package-lock.json` is deleted (DR-004).
  `scripts/server-lock/package-lock.json` is **not** stray:
  `scripts/copyServerAssets.cjs` copies it into the Functions dist so consumers
  can `npm ci` deterministically. Do not delete it.
- **Library data.** `scripts/std-library-scrapper/` and the two
  `featurescript-library*.json` files were recovered from `stash@{0}` by path
  (never `git stash apply`). Decision: `featurescript-library-organized.json`
  (1189 entries) is **committed** as runtime data; the raw
  `featurescript-library.json` (1400 entries) and the scraper's `library.html`
  input are **gitignored** and regenerated with `pnpm run scrape:all` — so
  `pnpm run organize:docs` cannot run from a clean checkout without a network
  scrape first.
- **Deploy trigger.** `deploy-production.yml` watched `main`; the default branch
  is `master`.

## Commands

pnpm is canonical (CI pins pnpm 11.5.2 and `pnpm-lock.yaml` exists; the stray
root `package-lock.json` was deleted under DR-004 — see "Local pre-work").

```
CI=true pnpm install          # required: node_modules may exist as empty dirs,
                              # and pnpm refuses to purge them without a TTY
pnpm test                     # vitest run: 116 files / 1153 tests (at d0a83e6)
pnpm test:ui                  # vitest UI run: 25 files / 151 tests (at d0a83e6)
pnpm run type-check           # vue-tsc --build over all three projects: 0 errors
pnpm run type-check:gate      # same run, parsed into counts; fails on any error (0/0/0)
pnpm run build:app            # vite build -> dist/app
pnpm run build:server         # tsc -p tsconfig.server.json + asset copy
pnpm run dev                  # vite dev server
```

`.github/workflows/ci.yml` runs install (`--frozen-lockfile`), `pnpm run
type-check`, `pnpm test` and both builds on every pull request against `master`,
and carries no exemptions — the compiler is clean repo-wide since #24 patched the
one dependency that used to report errors. Its GitHub-side run is unverified until
a branch is pushed.

`src/server/**` needs `@types/node-fetch` (devDependency) to type-check and
build; the runtime `node-fetch` itself comes from `scripts/server-lock`
via the copied lockfile, not from the root install.

## Type checking and the gate

`tsconfig.json` is a solution file: `"files": []` plus references to
`tsconfig.app.json`, `tsconfig.node.json` and `tsconfig.server.json`. It must
stay that way — before this was fixed, the root file was a stray standalone
config that shadowed all three, so the app was never checked under its own
settings, and `pnpm run type-check` emitted `.js` files into `src/`, which broke
`pnpm run build:app`.

`tsconfig.app.json` inherits `@vue/tsconfig/tsconfig.dom.json` with two
deliberate relaxations, `"strict": false` and `"verbatimModuleSyntax": false`:

- The app source has never been type-checked under this project's config and
  reports 212 errors under the preset (122 type-only imports, 44 uninitialized
  properties, ~46 strict-null/index). Tracked as issue **#25**. Do not turn
  strictness on without paying it down.
- `verbatimModuleSyntax: true` also breaks `vite build`: rollup cannot resolve
  deep type imports such as `rete-vue-plugin/_types/presets/classic/types`, and
  only import elision was hiding it.

**The gate is `pnpm run type-check:gate`** (`scripts/typecheck-gate.mjs`): it runs
the same build with `--force` and parses the diagnostics into counts, so CI can
fail on a number instead of a human reading a log. **Every error counts now,
wherever it lives** — the node_modules counter is still printed, but it no longer
buys an exemption. That is possible because issue **#24** removed the 25 errors
that used to live inside `onshape-typescript-fetch` (a source-only git tarball,
`main: "index.ts"`, no `.d.ts`, so `skipLibCheck` could not cover its generated
`.ts` models) with a `pnpm patch` recorded in `patches/` and wired through
`patchedDependencies` in `pnpm-workspace.yaml`. Removing that entry brings all 25
back and makes the gate print `GATE FAILED`, so the patch is load-bearing, not a
filter. A non-zero compiler exit with nothing parseable is itself a failure.

**Tests.** `pnpm test` is vitest (`vitest.config.ts`, node environment) and
covers the graph -> FeatureScript pipeline: the generator's indent/dedupe/header,
the node processor's main-path selection and leaf pruning, the linked-node walk
ordering, the DR-001 warning gate and the load-time selection guard, a
byte-identical graph serialize/deserialize round trip, and the Feature Studio
upload flow (payload byte-exactness, the read/diff/confirm/write ordering, the
error text surfaced verbatim). At `d0a83e6` that suite is 116 files / 1153 tests.
`pnpm test:ui` (`vitest.ui.config.ts`, jsdom) is the DOM/UI suite over the
rendered editor chrome: 25 files / 151 tests at `d0a83e6`. Run one file with
`pnpm test <path>` (or `npx vitest run <path>`).

Scraper scripts (see below): `pnpm run scrape:docs`, `pnpm run organize:docs`,
`pnpm run scrape:all`.

## File map

```
src/app/app.ts                     App entry: wires OnshapeAPI, Vue root
src/app/common/onshapeapi.ts       All Onshape API clients (onshape-typescript-fetch)
src/app/common/baseapp.ts          Extension bootstrap, OAuth, CSS injection
src/app/rete/editorbase.ts         Editor construction + buildStudio() codegen driver
src/app/rete/editor.ts             Demo entry: hardcoded chamfer nodes + 1k-line spec
src/app/rete/devEditor.ts          Demo entry with a full Loft spec (larger harness)
src/app/rete/rete-onshape-nodeprocessor.ts   Graph -> ordered node list (main path, pruning)
src/app/rete/nodes/                OnshapeNode base, DefineFeatureNode, CustomFeatureNode,
                                   OutputFeatureNode
src/app/rete/inputoutput/          Inputs/outputs, feature-spec-driven parameter inputs
src/app/rete/controls/             Control model bridging specs to Vue components
src/app/customization/             Node/socket/connection/control Vue components
src/app/onshape-utils/             AppStorage, NodeStore, FeatureStudioGenerator,
                                   btType<->FeatureScript helpers, client messaging
src/app/onshape/                   Onshape CSS/icons + featurescript-library*.json (scraped)
src/server/                        Azure Web App: oauth, refresh, getfile, api proxy, statics
scripts/std-library-scrapper/      FsDoc scraper + organizer (see "Data sources")
```

## What is live, dead, or absent

Live: extension bootstrap and OAuth, Rete canvas, node/connection rendering,
feature-spec-driven parameter controls, build pipeline producing FeatureScript
text, and the Feature Studio upload (`onshape-utils/featurestudioupload.ts`
— read, line diff, confirm via the in-app dialog service,
`updateFeatureStudioContents`, or `createFeatureStudio` when the element is
missing; the toolbar Upload button drives it — `App.vue:335` `runUpload()`).
Since #31 the deploy target is the active document plus the active graph's
recorded element ids (`onshape-utils/graphidentity.ts`); the legacy
browser-stored target key is cleared at startup (`src/app/app.ts:144` in
`start()`), and the persisted target shape is now the standalone
`FeatureStudioTarget` type (`onshape-utils/featurestudiotarget.ts:23`), stored
via `FeatureStudioTargetSettings` (`:193`) over `browserStorage()` (`:168`).

Also live — each of these was listed as "Absent" at `6e018aa`:

- Part Studio insertion: `addPartStudioFeature` at
  `onshape-utils/partstudiofeature.ts:623`, driven by toolbar Run
  (`App.vue:391`, insert at `:420`) into `App.insertPartStudioFeature`
  (`src/app/app.ts:813`).
- Debug-value evaluation: `evalFeatureScript` at
  `onshape-utils/evalfeaturescript.ts:453`, exposed to the debug grid via
  `App.vue:184` (`debugApi()`) and `:811`.
- Catalog node creation: `createNodeFromCatalogEntry`
  (`rete/catalog-node-factory.ts:179`), placed by `addNodeFromCatalog`
  (`rete/editorbase.ts:1462`); palette selection inserts at `App.vue:731`.
- Graph serialization through the toolbar: Save/Open (`App.vue:427` / `:433`)
  call `App.saveGraph` (`src/app/app.ts:273`) / `App.openGraph` (`:449`),
  which use the editor's `serializeGraph` (`rete/editorbase.ts:995`) /
  `loadGraph` (`:1014`), wired as providers at `App.vue:247-248`.
- Typed sockets: `OnshapeSocket.valueType` (`rete/onshapesockets.ts:17`)
  with compatibility refusal on connect (`:44`, `:53-56`); catalog ports
  carry `valueType` (`onshape/catalog/types.ts:52`).
- Expression-based codegen: the expression IR pre-pass and hoisted bindings
  in `rete/graph-codegen.ts:375-392` over
  `onshape-utils/expressioncodegen.ts`.
- Grouping in the real editor: `createGroupFromSelection`
  (`rete/editorbase.ts:1248`), group instances/boundaries under
  `src/app/rete/groups/`, frames parented by the scopes plugin.
- Log panel: `components/LogPanel.vue` rendered at `App.vue:794`, fed by
  the `BuildLogStore` (`logging/buildlog.ts`, `App.log` in `src/app/app.ts`).
- Settings/diff dialogs instead of browser prompts: the in-app dialog
  service (`ui/dialog.ts` — `confirm` `:165`, `openSettings` `:185`) backs
  the upload overwrite confirmation (`App.confirmUpload`, `src/app/app.ts:112`)
  and the toolbar Settings button (`App.vue:442` `runSettings()`); no raw
  browser `prompt()`/`confirm()` remains in `src/app` outside that service.

Removed (#87/#90): `refreshtoken()` and the settings-write path were removed
in #87; the legacy user-info/settings class and its startup read path were
deleted in #90 (that init could create a new Onshape document/element at
startup), and the `AppStorage` base remains for `NodeStore`. `NodeStore` is
live now — the #6 Save/Open paths construct it directly (`src/app/app.ts:185`,
`:287`, `:333`, `:381`). `rete-scopes-plugin`
is installed by the real editor for frames/grouping
(`rete/editorbase.ts:444-452`), not only by the standalone demo
`src/app/rete/scopes.ts`.

Absent: none of the previously listed items remain absent. Still not wired
into the app: `LiveSpecProvider.mergedEntries`
(`src/app/onshape/catalog/live-specs.ts:101`) has no non-test caller — the
app's live-spec use is `specResolverFor` in `src/app/app.ts` (see "Data
sources"). The legacy token-refresh GET method was removed in #87 (see
"Traps").

## Data sources

1. Live feature specs: `FeatureStudioApi.getFeatureStudioSpecs` — typed
   `BTFeatureSpec129` with UI parameters. Live use: on graph load,
   `App.specResolverFor` (`src/app/app.ts:402`, call at `:423`) fetches the
   active graph's defining Feature Studio specs and resolves stored
   `CustomFeature` spec references against them (consumed by `openGraph` at
   `src/app/app.ts:469`). The older `getStandardLibrary()` (`src/app/app.ts:875`,
   call at `:882`) still fetches the standard library's specs at startup and
   only logs the response. `LiveSpecProvider`
   (`src/app/onshape/catalog/live-specs.ts:72`, `mergedEntries` `:101`) sits
   over the same API but is not wired into the app yet (tests only).
2. Scraped FsDoc library: `featurescript-library.json` (1400 entries per its
   metadata) and `featurescript-library-organized.json` (1189 deduplicated:
   693 functions, 112 predicates, 87 types, 122 consts, 175 enums, per its
   `metadata.byDescriptor`). Generated by
   `scripts/std-library-scrapper/`. Consumed in `src/`:
   `catalog/spec-catalog.ts:15` imports the raw library and `defaultCatalog`
   (`:230`) builds the 1276-entry catalog (raw library plus curated/synthetic
   entries; count asserted in `catalog/__tests__/spec-catalog.test.ts`) that
   palette node creation reads; the organized file is the curated source
   read for the math signatures (`onshape-utils/mathexpr/functions.ts:5`),
   and both JSONs are copied into the app build (`vite.config.ts:69-70`).
   Scraped parameter types are often `value`/`array`/`map`, so typed ports
   need a curated map (`catalog/typemap.ts`) — do not assume the scrape is
   type-safe.

## Traps

- `node_modules/` can look installed while every package directory is empty.
  Check `find node_modules -type f | wc -l` before blaming the code. `pnpm
  install` needs `CI=true` if the modules dir already exists as empty dirs.
- `pnpm run type-check` is clean repo-wide (0 errors) since #24 patched the
  vendored client, and the gate counts *every* error now. If 25 errors about
  `onshape-typescript-fetch` models ever come back, the `patchedDependencies`
  entry in `pnpm-workspace.yaml` is missing or the lockfile no longer matches it
  — pnpm will refuse a frozen install in that state.
- `src/app/**` currently type-checks with `strict` and `verbatimModuleSyntax`
  off; turning either on reports ~212 errors (see "Type checking and the gate").
- `src/app/rete/editor.ts` and `devEditor.ts` are demo harnesses with inline
  spec literals; do not treat their hardcoded nodes as the product path.
- `git status` is noisy from CRLF/LF churn. Use
  `git diff --ignore-cr-at-eol` to see real edits. `.gitattributes` is now
  present, so this should be historical.
- A months-old stash (`stash@{0}`, 2026-06-08) contains the scraper and library
  JSON, but its application-code half predates later commits. Recover paths
  selectively, never `git stash apply`.
- The `/api` proxy returns upstream error bodies as plain text and sets
  `Proxy-Url`; error handling must read text, not assume JSON.
- `ClientMessaging.requestSelection` (interactive selection in the Onshape
  viewport) is an authoring gesture only — see amended DR-001: consume it to a
  reconstructible query, never persist a live selection.
- Onshape API method names differ from what intuition suggests; verify against
  the upstream generated client (`onshape-typescript-fetch`), not memory.
- **Token refresh is live via POST body** (#22, fixed): `getAccessToken()`
  (`src/app/common/onshapeapi.ts:237`) calls `RefreshToken()`
  (`src/app/common/oauth.ts:74` opens POST, `:86` sends a
  `{ refresh_token }` JSON body), the server registers `/refresh` POST-only
  (`src/server/index.ts:39`), and `src/server/refresh.ts:41-42` rejects a
  refresh token sent in the query string. The legacy `refreshtoken()` GET
  method was removed in #87; do not build on that former path.
- **`src/server/.env` no longer reaches the deployment package** (#23,
  fixed): `scripts/copyServerAssets.cjs:8-11` forbids copying it (or any
  credential file) into `dist/server/`, and `:39-51` copies only the
  allowlist of compiled `.js` handlers derived from `src/server/*.ts`;
  `scripts/deployServer.cjs` then zips that `dist/server/` tree. The
  local-file hazard remains: `src/server/.env` is gitignored
  (`.gitignore:31`) but not private — never hand-copy it into
  `dist/server/`; secrets belong in the Web App's Application Settings.

## Change protocol

1. Read `docs/design-rules.md`; if a change violates one, change the rule first.
2. Keep the gate green: `pnpm run type-check:gate`, plus `pnpm run build:app` and
   `pnpm run build:server`. Keep `pnpm test` green and add a failing test before
   fixing a defect.
3. Do not hand-edit generated FeatureScript in a Feature Studio; the generator
   owns that file (its header says so).
4. Keep line endings LF. Do not reintroduce CRLF files.
5. Update this file when you change architecture, commands, or the
   live/dead/absent picture above.
