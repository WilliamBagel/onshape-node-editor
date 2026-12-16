# onshape-node-editor

A node-graph editor that runs as an Onshape app extension (in an iframe
inside Onshape). You build a graph of typed nodes on the canvas; the editor
compiles it to FeatureScript, writes that FeatureScript into a Feature
Studio, can insert the resulting custom feature into a Part Studio, and can
evaluate the graph to inspect debug values while authoring.

## Setup

pnpm is canonical (DR-004 in `docs/design-rules.md`); Node is pinned in
`package.json` engines (`^20.19.0 || >=22.12.0`).

```sh
CI=true pnpm install   # CI=true is needed when node_modules already exists
                       # as empty directories (pnpm refuses to purge them
                       # without a TTY)
pnpm dev               # dev server (package.json script: dev)
pnpm test              # unit tests (vitest run); pnpm test:ui runs the UI suite
pnpm run build         # type-check + build:app + build:server
```

## Docs

- [`docs/walkthrough.md`](docs/walkthrough.md) — using the editor:
  Build/Upload/Run loop, node kinds, per-graph studios, organizing
  big graphs, shortcuts.
- [`AIREADME.md`](AIREADME.md) — repo map: live/dead/absent state, commands,
  file map, and traps.
- [`docs/extension-setup.md`](docs/extension-setup.md) — Onshape extension
  registration and setup.
- [`docs/design-rules.md`](docs/design-rules.md) — binding conventions
  (DR-001 selection handling, generated-FeatureScript ownership, pnpm-only,
  LF endings, persisted node paint order).

### Build and deploy the client app (GitHub Pages)

This builds only the web app into `dist/app`.

Publishing to `https://williambagel.github.io/onshape-node-editor/` is done by the
`deploy-production.yml` workflow, from a GitHub Actions artifact. There is no
`gh-pages` branch in that path: this repository's Pages settings use
`build_type=workflow`, so pushing build output to a branch would not change the
live site (verified — the live `index.html` references assets the `gh-pages`
branch does not contain, and the branch's asset 404s on the site).

```
pnpm run build:app   # build locally into dist/app
pnpm run deploy:app  # dispatch the deploy workflow for the current branch
```

`deploy:app` refuses unless the tree is clean and your HEAD is already on
`origin/<branch>`, because the workflow is dispatched against a ref that must
exist on GitHub; publishing from an unpushed branch would either fail or publish
an older commit than the one you tested. Pushing `master` publishes on its own
through the workflow's push trigger. To follow it:
`gh run list --workflow deploy-production.yml`.

The deployed URL is part of the Onshape extension registration, so it must stay
in step with `myclient` (`src/app/app.ts:68`), `public/redirect.html:17` and the
portal — see `docs/extension-setup.md` §7.

### UI QA dashboard (CI/CD product)

The exploratory UI QA dashboard lives at:

```
https://williambagel.github.io/onshape-node-editor/qa/
```

Since CI-1 (2026-12-13) it is built by the manual `explore-dashboard.yml`
workflow, not by ordinary deploys (the explore step cost ~163s of Actions
minutes on every publish and never gated it):

```sh
gh workflow run explore-dashboard.yml --ref <branch>
```

That workflow builds the app, starts the Vite dev entrypoint (the production
entrypoint requires Onshape OAuth and cannot boot outside the Onshape host),
runs `qa/harness/explorer.mjs` against the sample graph, annotates findings,
builds the QA dashboard app (`qa/dashboard/`, Vite -> `dist/qa-dashboard`),
copies the build plus `data/report.json` and screenshots into `dist/app/qa`,
and publishes app + dashboard. The dashboard is a real app loading report
JSON, not a generated HTML file; see `qa/README.md`. Findings are advisory
(known product gaps must not block the app), but a harness crash still fails
that workflow run. Between manual runs, ordinary deploys ship without a fresh
`/qa/`. Pull requests still run the same explorer in `ci.yml` and attach
`ui-qa-report-<run>` as a workflow artifact.

Run it locally with:

```sh
pnpm run dev
pnpm run explore:ui -- --out tmp/qa-runs/<id> --task make-filleted-cylinder
pnpm run build:qa-dashboard
pnpm run smoke:qa-dashboard
pnpm run qa:review -- --report tmp/qa-runs/<id>/report.json
```

Publishing from a branch other than `master`, without pushing `master`:

```
git checkout -b deploy/pages-$(git rev-parse --short HEAD)
git push -u origin deploy/pages-<sha>
pnpm run deploy:app
```

The `github-pages` environment carries a deployment branch policy that allows
`master`, `gh-pages` and `deploy/*`. `deploy-production.yml` declares that
environment, so a job on any other ref is rejected before the first step with
*"Branch ... is not allowed to deploy to github-pages due to environment
protection rules"*. Add a policy for a new pattern before dispatching from it:

```
gh api -X POST repos/<owner>/<repo>/environments/github-pages/deployment-branch-policies -f name='deploy/*'
```

### Build and deploy the server (Azure Web App)

Builds the server TypeScript into `dist/server`, then zip-deploys that folder
to an Azure App Service **Web App** via the Kudu zipdeploy endpoint (no
Azure Functions Core Tools involved):

```
pnpm run deploy:server
```

`scripts/deployServer.cjs` needs, from the root `.env` or the shell:
`AZURE_PUBLISH_USER` / `AZURE_PUBLISH_PASS` (publish-profile credentials from
the Azure portal) and `AZURE_WEBAPP_NAME` (`AZURE_FUNCTIONAPP_NAME` is still
accepted as a fallback). It exits loudly if any are missing or `npm ci` fails.

The live deployment ships one combined zip (server output at the root,
frontend under `onshape-node-editor/`, with `node_modules` included because
OneDeploy does not install dependencies) via `az webapp deploy --type zip`;
the server itself serves the frontend statics (`src/server/staticApp.ts`).
Rebuilding that combined zip is a manual deploy-time step — see
`docs/extension-setup.md`.

