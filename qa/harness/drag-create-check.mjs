// drag-create-check: Blender-style wire-drag gestures in the real editor.
//   1. Dragging an Id output onto the Define Feature node is REFUSED as a
//      parameter (Id is not a legal parameter kind) and changes nothing.
//   2. Dragging a Query output (qCreatedBy.return) onto Define CREATES a
//      Query parameter and rewires its single consumer (chamfer.entities)
//      from the producer to the new parameter.
//   3. Dragging a socket link to empty canvas opens the create menu at the
//      drop point; picking `vector` creates the node AND auto-connects the
//      dragged definition.length output to its first compatible input (x).
//
// Usage:
//   pnpm run qa:drag-create   (spawns its own dev server on :5238)
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { ensureServer } from './lib/dev-server.mjs';

const server = await ensureServer({ port: 5238, label: 'drag-create' });
const URL = process.env.QA_URL ?? server.url;
const OUT = 'tmp/qa-runs/drag-create/';
ownOutputDir(OUT);

const failures = [];
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
    if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fixtureText = readFileSync('qa/fixtures/testcubechamfer-graph.json', 'utf8');

const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
    args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(String(err?.message ?? err)));

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
    () => window.controls != null && window.editor?.getNodes?.().length >= 4,
    null, { timeout: 45000 },
);
await sleep(800);

const loaded = await page.evaluate((text) => window.controls.loadGraph(text), fixtureText);
check('setup: fixture loads 5 nodes', loaded?.nodes === 5, JSON.stringify(loaded));
await sleep(1200);

// Resolve node ids by role/title from the live editor.
const ids = await page.evaluate(() => {
    const nodes = window.editor.getNodes();
    const byTitle = (title) => nodes.find((n) => n.getTitle?.() === title)?.id;
    const titleOf = (id) => nodes.find((n) => n.id === id)?.getTitle?.() ?? '';
    const found = {
        define: nodes.find((n) => window.controls.isDefineFeatureNode(n.id))?.id,
        cube: byTitle('Cube'),
        qcreatedby: nodes.find((n) => n.utilityId === 'qCreatedBy')?.id ?? byTitle('qCreatedBy'),
        chamfer: byTitle('Chamfer'),
    };
    return { ...found, titles: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, titleOf(v)])) };
});
check('setup: role ids resolved', Boolean(ids.define && ids.cube && ids.qcreatedby && ids.chamfer), JSON.stringify(ids));

// Socket centers by (nodeId, side, key): output sockets are the right-hand
// column, inputs the left; DOM order matches the node's socket-key order.
async function socketCenter(role, side, key) {
    return page.evaluate(({ title, side, key }) => {
        // Custom node components set no data-node-id; locate by title text
        // (the same approach the other harnesses use with `.node`).
        const el = [...document.querySelectorAll('.node')]
            .find((n) => (n.textContent ?? '').includes(title));
        if (!el) return null;
        const node = window.editor.getNodes().find((n) => n.getTitle?.() === title);
        const keys = Object.keys(side === 'output' ? node.outputs : node.inputs);
        const index = keys.indexOf(key);
        if (index < 0) return null;
        const rect = el.getBoundingClientRect();
        const containers = [...el.querySelectorAll('.socket-container')];
        const entries = containers.map((c) => {
            const s = c.querySelector('.socket');
            const b = s.getBoundingClientRect();
            return { x: b.x + b.width / 2, y: b.y + b.height / 2, right: b.x > rect.x + rect.width / 2 };
        });
        const sideEntries = entries.filter((e) => (side === 'output' ? e.right : !e.right))
            .sort((a, b) => a.y - b.y);
        const orderedKeys = [...keys].sort((a, b) => {
            const rank = (k) => (k === 'context' || k === 'id' ? -1 : 0);
            return rank(a) - rank(b);
        });
        const target = sideEntries[orderedKeys.indexOf(key)] ?? sideEntries[index];
        return target ?? null;
    }, { title: ids.titles[role], side, key });
}

async function nodeCenter(role) {
    return page.evaluate((title) => {
        const el = [...document.querySelectorAll('.node')]
            .find((n) => (n.textContent ?? '').includes(title));
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    }, ids.titles[role]);
}

async function drag(from, to) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 14 });
    await page.mouse.up();
    await sleep(900);
}

const connSet = () => page.evaluate(() => window.editor.getConnections()
    .map((c) => `${c.source}.${c.sourceOutput}->${c.target}.${c.targetInput}`));
const defineParams = () => page.evaluate(() => window.controls.getDefineFeatureState()?.parameters ?? []);

// --- Case 1: Id output onto Define is refused -------------------------------
{
    const from = await socketCenter('cube', 'output', 'id');
    const to = await nodeCenter('define');
    check('1: located cube.id output + define node', Boolean(from && to));
    const before = await connSet();
    await drag(from, to);
    const after = await connSet();
    const params = await defineParams();
    check('1: graph unchanged after Id parameterization refusal', after.length === before.length && after.every((c, i) => c === before[i]), `before=${before.length} after=${after.length}`);
    check('1: no parameter created for Id', params.length === 1 && params[0].socketKey === 'definition.length', JSON.stringify(params.map((p) => p.socketKey)));
}

// --- Case 2: Query output onto Define parameterizes the wire ----------------
{
    const from = await socketCenter('qcreatedby', 'output', 'return');
    const to = await nodeCenter('define');
    check('2: located qCreatedBy.return output', Boolean(from && to));
    await drag(from, to);
    // Parameterize is async (node rebuild + rewire); poll briefly.
    await page.waitForFunction(() => {
        const conns = window.editor.getConnections();
        return conns.some((c) => c.sourceOutput?.startsWith('definition.') && c.targetInput === 'entities');
    }, null, { timeout: 25000 }).catch(() => {});
    const params = await defineParams();
    const queryParams = params.filter((p) => p.valueType === 'Query');
    check('2: Query parameter created on Define', queryParams.length === 1, JSON.stringify(params.map((p) => `${p.socketKey}:${p.valueType}`)));
    const conns = await connSet();
    const rewired = conns.find((c) => c.endsWith(`->${ids.chamfer}.entities`));
    check('2: chamfer.entities rewired to the new parameter', Boolean(rewired && rewired.startsWith(`${ids.define}.definition.`)), rewired ?? `none among: ${conns.join(' | ')}`);
    check('2: producer output now feeds nothing', !conns.some((c) => c.startsWith(`${ids.qcreatedby}.return`)));
}

// --- Case 3: drag to empty canvas -> create menu + auto-connect -------------
{
    const from = await socketCenter('define', 'output', 'definition.length');
    const containerBox = await page.locator('.rete').first().boundingBox().catch(() => null)
        ?? await page.evaluate(() => {
            const el = document.querySelector('.node')?.closest('div');
            const r = document.body.getBoundingClientRect();
            return { x: r.x, y: r.y + 120 };
        });
    const to = { x: containerBox.x + 70, y: containerBox.y + 330 };
    check('3: located definition.length output', Boolean(from));
    await drag(from, to);
    const menu = page.getByTestId('context-menu');
    const menuVisible = await menu.isVisible().catch(() => false);
    check('3: create menu opened at drop point', menuVisible);
    if (menuVisible) {
        await page.getByTestId('context-menu-search-input').fill('vector');
        await sleep(500);
        // Exact leaf (`vector`), not the /vector/i tail (VectorInPlane... etc).
        const clicked = await page.evaluate(() => {
            const item = [...document.querySelectorAll('[data-testid="context-menu"] [role="menuitem"]')]
                .find((e) => e.querySelector('.content')?.textContent.trim().endsWith('vector'));
            if (!item) return false;
            item.click();
            return true;
        });
        check('3: exact vector leaf found', clicked);
        await sleep(1000);
        const nodeCount = await page.evaluate(() => window.editor.getNodes().length);
        check('3: vector node created from menu', nodeCount === 6, `nodes=${nodeCount}`);
        const conns = await connSet();
        const auto = conns.find((c) => c.startsWith(`${ids.define}.definition.length->`) && c.endsWith('.x'));
        check('3: dragged output auto-connected to vector.x', Boolean(auto), auto ?? conns.join(' | '));
    }
}

// --- Case 4: grey Auto Input node — drag a wire onto it ---------------------
{
    // Fresh fixture so qCreatedBy.return -> chamfer.entities exists again.
    await page.evaluate((text) => window.controls.loadGraph(text), fixtureText);
    await sleep(1200);
    const containerBox = await page.locator('.rete').first().boundingBox().catch(() => null)
        ?? await page.evaluate(() => {
            const el = document.querySelector('.node')?.closest('div');
            const r = document.body.getBoundingClientRect();
            return { x: r.x, y: r.y + 120 };
        });
    const menuPoint = { x: containerBox.x + 70, y: containerBox.y + 430 };
    await page.mouse.click(menuPoint.x, menuPoint.y, { button: 'right' });
    await sleep(700);
    const menu = page.getByTestId('context-menu');
    const menuVisible = await menu.isVisible().catch(() => false);
    check('4: context menu opened on empty canvas', menuVisible);
    if (menuVisible) {
        await page.getByTestId('context-menu-search-input').fill('Auto Input');
        await sleep(500);
        const clicked = await page.evaluate(() => {
            const item = [...document.querySelectorAll('[data-testid="context-menu"] [role="menuitem"]')]
                .find((e) => (e.textContent ?? '').includes('Auto Input'));
            if (!item) return false;
            item.click();
            return true;
        });
        check('4: Auto Input leaf found and picked', clicked);
        await sleep(1000);
        const auto = await page.evaluate(() => {
            const node = window.editor.getNodes().find((n) => n.getTitle?.().startsWith('Auto Input'));
            return node ? { id: node.id, title: node.getTitle() } : null;
        });
        check('4: grey Auto Input node created unbound', Boolean(auto) && !auto.title.includes('definition.'), JSON.stringify(auto));
        if (auto) {
            const from = await socketCenter('qcreatedby', 'output', 'return');
            const to = await page.evaluate((title) => {
                const el = [...document.querySelectorAll('.node')]
                    .find((n) => (n.textContent ?? '').includes(title));
                if (!el) return null;
                const b = el.getBoundingClientRect();
                return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
            }, 'Auto Input');
            check('4: located qCreatedBy.return and Auto Input node', Boolean(from && to));
            await drag(from, to);
            await sleep(1500);
            const params = await defineParams();
            check('4: parameter definition.return created on Define', params.some((p) => p.socketKey === 'definition.return'), JSON.stringify(params.map((p) => p.socketKey)));
            const boundTitle = await page.evaluate((id) => window.editor.getNode(id)?.getTitle?.() ?? '', auto.id);
            check('4: Auto Input bound to the new parameter', boundTitle.includes('definition.return'), boundTitle);
            const conns = await connSet();
            const rewired = conns.find((c) => c.endsWith(`->${ids.chamfer}.entities`));
            check('4: chamfer.entities rewired through Auto Input.out', Boolean(rewired && rewired.startsWith(`${auto.id}.out`)), rewired ?? conns.join(' | '));
        }
    }
}

// --- Case 5: drag-over highlighting (usability plan P0 #3) ------------------
{
    await page.evaluate((text) => window.controls.loadGraph(text), fixtureText);
    await sleep(1200);
    const from = await socketCenter('qcreatedby', 'output', 'return');
    const to = await nodeCenter('define');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await sleep(300);
    const highlighted = await page.evaluate((title) => {
        const el = [...document.querySelectorAll('.node')]
            .find((n) => (n.textContent ?? '').startsWith(title));
        return el?.classList.contains('drag-drop-valid') ?? false;
    }, ids.titles.define);
    check('5: Define node ringed mid-drag (valid drop target)', highlighted);
    await page.mouse.move(to.x + 320, to.y + 260, { steps: 8 });
    await sleep(300);
    const cleared = await page.evaluate((title) => {
        const el = [...document.querySelectorAll('.node')]
            .find((n) => (n.textContent ?? '').startsWith(title));
        return el?.classList.contains('drag-drop-valid') ?? false;
    }, ids.titles.define);
    check('5: highlight cleared over empty canvas', cleared === false);
    await page.mouse.up();
    await sleep(800);
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(300);
}

check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

console.log(`\n${failures.length === 0 ? 'ALL PASS' : `${failures.length} FAILURE(S)`} — report: ${OUT}report.json`);
await browser.close().catch(() => {});
process.exit(failures.length === 0 ? 0 : 1);
