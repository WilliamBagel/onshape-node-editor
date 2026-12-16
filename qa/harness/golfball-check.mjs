// golfball-check: the 12-dimple golfball graph must keep loading
// and building in the real editor. Pinned fixture:
// qa/fixtures/golfball-graph.json (sphere blank minus 12 cutter
// spheres at icosahedron vertices, each placed via opTransform
// (knob-teeth chain), collected qUnion -> booleanBodies SUBTRACTION
// tools with wired qCreatedBy targets — pattern behind #104).
// Wave 4n fix (owner 2026-12-15): v1 had one cutter wired
// UNtransformed (internal void, one visible dimple).
//
// Asserts:
//   1. loadGraph(fixture) resolves with the fixture's node count and no load error.
//   2. The editor holds exactly the fixture's nodes (+ its frame nodes) / connections.
// Counts derive from the fixture file (2026-12-15 framing+params pass made hard pins rot).
//   3. studioEvents.build() succeeds; the FeatureScript contains both
//      sphere radii, the opTransform cutter placement, and the
//      SUBTRACTION boolean with qCreatedBy queries.
//   4. Re-serializing preserves node/connection counts.
//   5. No page errors during load/build.
//
// Usage:
//   pnpm run qa:golfball   (spawns its own dev server on :5248)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { ensureServer } from './lib/dev-server.mjs';

const server = await ensureServer({ port: 5248, label: 'golfball' });
const URL = process.env.QA_URL ?? server.url;
const OUT = 'tmp/qa-runs/golfball/';
ownOutputDir(OUT);

const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(name);
};

const fixtureText = readFileSync('qa/fixtures/golfball-graph.json', 'utf8');
const fixture = JSON.parse(fixtureText);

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
check(`loadGraph reports ${fixture.nodes.length} nodes`, loaded.nodes === fixture.nodes.length, String(loaded.nodes));

await page.waitForTimeout(800);
const inventory = await page.evaluate(() => ({
    nodes: window.editor.getNodes().length,
    connections: window.editor.getConnections().length,
}));
check('editor holds fixture graph (+frames)', inventory.nodes === fixture.nodes.length + (fixture.frames?.length ?? 0), String(inventory.nodes));
check('editor holds fixture wires', inventory.connections === fixture.connections.length, String(inventory.connections));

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
    check('ball radius emitted', built.source.includes('21.35 * millimeter'));
    check('cutter radius emitted', built.source.includes('3.5 * millimeter'));
    check('12 dimple cutters placed', (built.source.match(/opTransform\(context,/g) || []).length >= 12, String((built.source.match(/opTransform\(context,/g) || []).length));
    check('cutter placed via opTransform', built.source.includes('opTransform(context,'));
    check('SUBTRACTION boolean emitted', built.source.includes('"operationType": BooleanOperationType.SUBTRACTION'));
    check('booleanBodies emitted', /booleanBodies\(context\d*,/.test(built.source));
    check('qCreatedBy queries emitted', built.source.includes('qCreatedBy(id +'));
}

const roundTrip = await page.evaluate(() => {
    const graph = JSON.parse(window.controls.serializeGraph());
    return { nodes: graph.nodes.length, connections: graph.connections.length };
});
check('round-trip keeps fixture nodes', roundTrip.nodes === fixture.nodes.length, String(roundTrip.nodes));
check('round-trip keeps fixture connections', roundTrip.connections === fixture.connections.length, String(roundTrip.connections));

await page.screenshot({ path: `${OUT}golfball.png` });
check('no page errors', pageErrors.length === 0, pageErrors.join(' ;; ').slice(0, 300));

await browser.close();
if (failures.length > 0) {
    console.log(`GOLFBALL FAIL (${failures.length}): ${failures.join(', ')}`);
    process.exit(1);
}
console.log('GOLFBALL PASS');
