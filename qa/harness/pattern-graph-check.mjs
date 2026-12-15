// pattern-graph-check: the owner's cube->qCreatedBy->chamfer graph must
// keep loading and building in the real editor. The graph is pinned as a
// fixture (qa/fixtures/pattern-graph.json, captured live from the
// deployed editor) and loaded here through the same loadGraph path the UI
// Open flow uses, then built through studioEvents so the REAL codegen runs
// against it in a browser on every deploy.
//
// Asserts:
//   1. loadGraph(fixture) resolves with 5 nodes and no load error.
//   2. The editor holds exactly the fixture's 5 nodes / 6 connections.
//   3. studioEvents.build() succeeds and the FeatureScript contains the
//      definition.length precondition + sideLength wiring, the
//      qCreatedBy BODY query, and the linearPattern call with distance wired.
//   4. Re-serializing preserves the qCreatedBy entityType literal (BODY)
//      and the connection set.
//   5. No page errors during load/build (console errors are reported but
//      only page errors fail — the app logs expected dev warnings).
//
// Usage:
//   pnpm run qa:pattern-graph   (spawns its own dev server on :5213)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { ensureServer } from './lib/dev-server.mjs';

const server = await ensureServer({ port: 5218, label: 'pattern-graph' });
const URL = process.env.QA_URL ?? server.url;
const OUT = 'tmp/qa-runs/pattern-graph/';
ownOutputDir(OUT);

const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(name);
};

const fixtureText = readFileSync('qa/fixtures/pattern-graph.json', 'utf8');

const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
    args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.controls != null && window.editor != null, null, { timeout: 30000 });
await page.waitForTimeout(1000);

const loaded = await page.evaluate(async (text) => {
    try {
        const result = await window.controls.loadGraph(text);
        return { ok: true, nodes: result.nodes, warnings: result.warnings };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
}, fixtureText);
check('loadGraph(fixture) resolves', loaded.ok === true, loaded.ok ? `${loaded.nodes} nodes` : loaded.error);
check('loadGraph reports 7 nodes', loaded.nodes === 7, String(loaded.nodes));

await page.waitForTimeout(800);
const inventory = await page.evaluate(() => ({
    nodes: window.editor.getNodes().length,
    connections: window.editor.getConnections().length,
}));
check('editor holds fixture graph (7 nodes)', inventory.nodes === 7, String(inventory.nodes));
check('editor holds fixture wires (8 connections)', inventory.connections === 8, String(inventory.connections));

const built = await page.evaluate(async () => {
    try {
        const source = await window.controls.studioEvents.build();
        return { ok: true, source: String(source) };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
});
check('studioEvents.build() succeeds', built.ok === true, built.ok ? `${built.source.length} bytes` : built.error);
if (built.ok) {
    check('precondition declares definition.length', built.source.includes('isLength(definition.length, NONNEGATIVE_LENGTH_BOUNDS)'));
    check('cube sideLength literal 0.025m', built.source.includes('"sideLength": 0.025 * meter'));
    check('qCreatedBy called with EntityType.BODY', built.source.includes('EntityType.BODY'));
    check('linearPattern emitted', built.source.includes('linearPattern('));
    check('pattern distance literal 0.025m', built.source.includes('"distance": 0.025 * meter'));
    check('direction from cube EDGEs', built.source.includes('EntityType.EDGE'));
    check('single edge via qNthElement', built.source.includes('qNthElement('));
}

const roundTrip = await page.evaluate(() => {
    const graph = JSON.parse(window.controls.serializeGraph());
    const qcb = graph.nodes.find((n) => n.functionName === 'qCreatedBy');
    return {
        nodes: graph.nodes.length,
        connections: graph.connections.length,
        entityType: qcb?.literals?.entityType ?? null,
    };
});
check('round-trip keeps 7 nodes', roundTrip.nodes === 7, String(roundTrip.nodes));
check('round-trip keeps 8 connections', roundTrip.connections === 8, String(roundTrip.connections));
check('round-trip keeps entityType=BODY literal', roundTrip.entityType === 'EntityType.BODY', String(roundTrip.entityType));

await page.screenshot({ path: `${OUT}pattern-graph.png` });
check('no page errors', pageErrors.length === 0, pageErrors.join(' ;; ').slice(0, 300));

await browser.close();
if (failures.length > 0) {
    console.log(`PATTERNGRAPH FAIL (${failures.length}): ${failures.join(', ')}`);
    process.exit(1);
}
console.log('PATTERNGRAPH PASS');
