// testcubechamfer-check: the owner's cube->qCreatedBy->chamfer graph must
// keep loading and building in the real editor. The graph is pinned as a
// fixture (qa/fixtures/testcubechamfer-graph.json, captured live from the
// deployed editor) and loaded here through the same loadGraph path the UI
// Open flow uses, then built through studioEvents so the REAL codegen runs
// against it in a browser on every deploy.
//
// Asserts:
//   1. loadGraph(fixture) resolves with 5 nodes and no load error.
//   2. The editor holds exactly the fixture's 5 nodes / 6 connections.
//   3. studioEvents.build() succeeds and the FeatureScript contains the
//      definition.length precondition + sideLength wiring, the
//      qCreatedBy(id..., EntityType.EDGE) call, and the chamfer call.
//   4. Re-serializing preserves the qCreatedBy entityType literal (EDGE)
//      and the connection set.
//   5. No page errors during load/build (console errors are reported but
//      only page errors fail — the app logs expected dev warnings).
//
// Usage:
//   pnpm run qa:testcubechamfer   (spawns its own dev server on :5213)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { ensureServer } from './lib/dev-server.mjs';

const server = await ensureServer({ port: 5213, label: 'testcubechamfer' });
const URL = process.env.QA_URL ?? server.url;
const OUT = 'tmp/qa-runs/testcubechamfer/';
ownOutputDir(OUT);

const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(name);
};

const fixtureText = readFileSync('qa/fixtures/testcubechamfer-graph.json', 'utf8');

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
check('loadGraph reports 5 nodes', loaded.nodes === 5, String(loaded.nodes));

await page.waitForTimeout(800);
const inventory = await page.evaluate(() => ({
    nodes: window.editor.getNodes().length,
    connections: window.editor.getConnections().length,
}));
check('editor holds fixture graph (5 nodes)', inventory.nodes === 5, String(inventory.nodes));
check('editor holds fixture wires (6 connections)', inventory.connections === 6, String(inventory.connections));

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
    check('cube sideLength wired from definition.length', built.source.includes('"sideLength": definition.length'));
    check('qCreatedBy called with EntityType.EDGE', built.source.includes('qCreatedBy(id + "n_fadd08d22ae8e4dd", EntityType.EDGE)'));
    check('chamfer emitted', built.source.includes('chamfer(context,'));
    check('no bare entityType identifier', !built.source.includes(', entityType)'));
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
check('round-trip keeps 5 nodes', roundTrip.nodes === 5, String(roundTrip.nodes));
check('round-trip keeps 6 connections', roundTrip.connections === 6, String(roundTrip.connections));
check('round-trip keeps entityType=EDGE literal', roundTrip.entityType === 'EntityType.EDGE', String(roundTrip.entityType));

await page.screenshot({ path: `${OUT}testcubechamfer.png` });
check('no page errors', pageErrors.length === 0, pageErrors.join(' ;; ').slice(0, 300));

await browser.close();
if (failures.length > 0) {
    console.log(`TESTCUBECHAMFER FAIL (${failures.length}): ${failures.join(', ')}`);
    process.exit(1);
}
console.log('TESTCUBECHAMFER PASS');
