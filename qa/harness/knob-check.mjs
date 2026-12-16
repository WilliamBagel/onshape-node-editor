// knob-check: the bored-disc-with-teeth graph must keep loading and
// building in the real editor. Pinned fixture: qa/fixtures/knob-graph.json
// (Wave 3b sketch disc + bore sketch extrude REMOVE + golfball-pattern
// rim teeth via booleanBodies SUBTRACTION).
//
// Asserts: loadGraph resolves; editor holds the fixture's nodes/wires;
// build emits both sketch captures, the REMOVE bore, 12 opTransform
// teeth placements and the SUBTRACTION boolean; round-trip preserves
// counts; no page errors.
//
// Usage: pnpm run qa:knob  (own dev server on :5249)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { ensureServer } from './lib/dev-server.mjs';

const LABEL = 'knob';
const server = await ensureServer({ port: 5249, label: LABEL });
const URL = process.env.QA_URL ?? server.url;
const OUT = 'tmp/qa-runs/knob/';
ownOutputDir(OUT);

const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(name);
};

const fixtureText = readFileSync('qa/fixtures/knob-graph.json', 'utf8');
const fixture = JSON.parse(fixtureText);
const expectedNodes = fixture.nodes.length;
const expectedConns = fixture.connections.length;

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
check(`loadGraph reports ${expectedNodes} nodes`, loaded.nodes === expectedNodes, String(loaded.nodes));

await page.waitForTimeout(800);
const inventory = await page.evaluate(() => ({
    nodes: window.editor.getNodes().length,
    connections: window.editor.getConnections().length,
}));
check(`editor holds ${expectedNodes} nodes (+frames)`, inventory.nodes === expectedNodes + (fixture.frames?.length ?? 0), String(inventory.nodes));
check(`editor holds ${expectedConns} connections`, inventory.connections === expectedConns, String(inventory.connections));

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
    const captures = (built.source.match(/newSketchOnPlane\(context/g) ?? []).length;
    check('two sketch captures emitted', captures === 2, String(captures));
    check('bore REMOVE emitted', built.source.includes('"operationType": NewBodyOperationType.REMOVE'));
    const transforms = (built.source.match(/opTransform\(context/g) ?? []).length;
    check('12 teeth placements emitted', transforms === 12, String(transforms));
    check('qUnion emitted', built.source.includes('qUnion('));
    check('SUBTRACTION boolean emitted', built.source.includes('"operationType": BooleanOperationType.SUBTRACTION'));
}

const roundTrip = await page.evaluate(() => {
    const graph = JSON.parse(window.controls.serializeGraph());
    return { nodes: graph.nodes.length, connections: graph.connections.length };
});
check(`round-trip keeps ${expectedNodes} nodes`, roundTrip.nodes === expectedNodes, String(roundTrip.nodes));
check(`round-trip keeps ${expectedConns} connections`, roundTrip.connections === expectedConns, String(roundTrip.connections));

await page.screenshot({ path: `${OUT}knob.png` });
check('no page errors', pageErrors.length === 0, pageErrors.join(' ;; ').slice(0, 300));

await browser.close();
if (failures.length > 0) {
    console.log(`KNOB FAIL (${failures.length}): ${failures.join(', ')}`);
    process.exit(1);
}
console.log('KNOB PASS');
