# CDP e2e process (live Brave / Onshape L4)

Formalized 2026-12-12 from the ad-hoc `/tmp/cdp_*.py` drives that proved
Save/Build/Upload live and root-caused the Run blockers. Code:
`qa/cdp/brave_cdp.py` (driver) + `qa/cdp/l4_run_check.py` (scenario).
This doc is the process; the code is the tooling. If they disagree, fix
both in the same change.

## When CDP vs headless harness

- Headless (Playwright, `qa/harness/*`, `pnpm run qa:*`): default for
  everything that does not need a real Onshape document/session. CI runs
  these on the deploy branch; they must stay green without Brave.
- CDP (this process): only for L4 claims that need the real document —
  Save to the app element, Upload to a Feature Studio, Run inserting
  into the open Part Studio (#88). Never use CDP to work around missing
  code: if the drive hits an app defect, stop, record the exact log
  line, and fix the code (generated FeatureScript is never hand-edited;
  the app generates it, the app fixes it).

## Preconditions

1. Brave running with remote debugging:
   `brave --remote-debugging-port=9224` (owner's profile). Confirm with
   `curl http://127.0.0.1:9224/json/list`.
2. Owner signed in to Onshape in that profile; target document open.
   CDP never logs in, never reads credentials, never accepts codes.
3. The node-editor extension installed and enabled in that profile.
4. Python with `websockets` (Hermes venv has it; system python3 may not:
   `ModuleNotFoundError: No module named 'websockets'` means wrong python).
5. Single driver: exactly one agent/session drives the profile at a
   time. Detached continuations must not drive Brave concurrently with
   an active session (checkpoint carries the same warning).

## Target topology

- Top-level page target: `cad.onshape.com/documents/<did>/...` — the
  document, tab bar, extension strip.
- Editor iframe target: `...onshape-node-editor...` (excluding the
  `redirect.html` OAuth bounce) — exposes `window.controls`
  (`serializeGraph`, `loadGraph`) and `window.controls (serializeGraph-based readiness; window.editor is dev-only since #98 item 2)`.
- Readiness probe: `typeof window.controls` + node count
  (`object|<n>` = ready). Poll `/json/list` until the iframe target
  appears and answers; the OAuth handshake takes seconds.

## Rules learned live (do not rediscover)

1. Trusted gestures: the extension panel only completes its handshake
   after a trusted click. Synthetic JS `click()` on the strip icon
   opens the panel but stalls in `redirect.html`. Use CDP
   `Input.dispatchMouseEvent` (`CDPClient.trusted_click`).
   Inside the editor iframe, JS clicks on app buttons are fine.
2. Reload the top page, never the iframe: `Page.reload` on an iframe
   target fails with -32000 ("top-level targets" only).
3. Fire-and-poll for slow calls: `loadGraph` can exceed a 30s evaluate
   timeout and still land. Fire it, then poll node count separately;
   never treat a timeout as proof of failure (or success).
4. Extension strip icons are unlabeled CDN imgs. Enumerate them
   (`extension_strip_icons`), identify by position/order from a fresh
   enumeration (lowest entry = node editor in the current layout), and
   record the enumeration in artifacts. No hard-coded coordinates.
5. Assert on the editor's own log lines (`Saved graph ... verified`,
   `Built FeatureScript`, `Wrote ... to Feature Studio`, Run
   inserted/updated), dumped from DOM text — screenshots are supporting
   evidence only.
6. Back up before you mutate: serialize the in-editor graph to the
   artifacts dir before any `loadGraph`, reload, or dialog click that
   could lose unsaved state. Restore = `loadGraph(backup)` + poll +
   Save re-verification.
7. Dialogs are part of the flow, not obstacles: Upload overwrite
   confirm, Run target picker, name prompts. Drive them explicitly and
   log which branch was taken. A name prompt on Run means identity is
   unbound — that is a finding (adopt-by-name should have bound it),
   not something to click through blindly (clicking through mints
   duplicate elements).

## Running the L4 check

    ONSHAPE_DOC_ID=<did> GRAPH_JSON=qa/fixtures/testcubechamfer-graph.json \
      <venv-python> qa/cdp/l4_run_check.py

Steps: find page → open panel (trusted) → back up current graph → load
fixture graph → Build → Upload (confirm overwrite if prompted) → Run →
PASS only if the log reports the feature inserted/updated. Exit code
is the verdict; artifacts (DOM dumps, screenshots, pre-load backup)
land in `~/.hermes/cache/scratch/cdp-e2e/<timestamp>/`.

## Recording a drive

Every CDP session that matters leaves: the exact log lines (pass/fail
markers), the step sequence actually driven, artifacts path, and any
app defect found (filed as an issue with the log line quoted). "Drove
it and it seemed fine" is not evidence; the log assertion is.

## Known fragilities

- Strip icon order changes when extensions are added/removed — always
  re-enumerate; wrong icon opens a foreign extension (observed: FRC
  Design). Verify the iframe URL before driving editor steps.
- Brave profile switches/restarts move the CDP port — re-discover via
  process list / `/json/list` on 9222/9224 before assuming.
- Onshape tab bar labels collide (multiple "My Graph" elements from
  earlier duplicates): act by element id/URL segment, not label text,
  and treat duplicate claimants as drift findings (#103), not as tabs
  to guess between.

## Run-insert verification (proven live 2026-12-12, deploy 2505b34)

The full Run path (Build -> Upload -> Run -> insert into the open Part
Studio) was driven end-to-end and verified three ways:

1. **Fetch-hook capture beats log scraping.** Wrap `window.fetch` in the
   editor iframe before clicking Run and record every non-GET request
   whose URL contains `/partstudios/` (request body + cloned response
   text). Run failures (HTTP 400 with the server's message, e.g.
   "Parameter length ... does not match its feature spec") do NOT reliably
   surface as leaf text in the log panel polls; the captured response is
   ground truth. Success = status 200 + `BTFeatureDefinitionResponse-1617`
   with a `featureId`.
2. **Verify server-side, not from the panel.** Specs:
   `GET /api/v10/featurestudios/d/<did>/w/<wvmid>/e/<eid>/featurespecs`
   (contents: same path without suffix). Part Studio feature list:
   `GET /api/v10/partstudios/d/<did>/w/<wvmid>/e/<eid>/features` and
   search the body for the featureType. Never trust the Ace buffer in the
   Feature Studio tab (persisted local draft; auto-commits on tab switch).
3. **Reload after every deploy.** An already-open editor iframe keeps
   running the previous bundle in memory; a Run against it silently uses
   old code. `Page.reload` on the TOP-LEVEL target only (iframe reload
   errors -32000), reopen the panel via the bottom strip icon
   (`div.split-toggle-button` with `img`, last one; JS `.click()` works
   in a Part Studio tab), then `wait_for_editor` + confirm the asset
   filename in the iframe matches the live site's current asset.
4. **Do not touch the Feature Studio tab between Upload and Run** (Ace
   draft auto-commit race); wait ~90s for the server build, then Run.

## Panel-init wedge (2026-12-12 drives)

Symptom: the extension panel renders fully (Run/Build/Upload, graph
area) but `window.controls` is never assigned — `editor_ready` stays
`undefined|-1` indefinitely, with no console exception and no pending
network. It happens on deployed bundles too (not injector-specific),
most often after synthetic (JS `.click()`) panel opens or on a
backgrounded/occluded tab; consistent with an init step awaiting a
frame/visibility signal. Recovery that worked in drives 27/28:
top-level `Page.reload` (fresh document), reopen, `Page.bringToFront`.
`wait_for_editor` now performs the bring-to-front + focus-emulation
steps on both targets every poll cycle. If a drive still wedges, reload
the tab once and reopen — do not keep toggling the same iframe.

## Local bundle injection (2026-12-13)

`qa/cdp/inject_local_bundle.py` serves a local `pnpm run build:app`
dist for the deployed extension URLs via CDP Fetch interception
(browser auto-attach, both sessions), so live iteration needs no
GitHub Actions deploy. Proven: local HTML served and the app boots
local code. Asset responses may be cache-served (no-store mitigates);
kill the injector to return to deployed builds.
