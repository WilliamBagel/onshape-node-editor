// node-chrome-check: browser regression check for node chrome fixes. Drives real UI (mouse drag to wire sockets, map expand does NOT
// apply to the wired pairs here so sockets survive, node collapse) and
// measures rendered geometry — connection endpoints vs live socket centers
// (screen px, path endpoint projected via getScreenCTM), title weight, quantity
// font, caret offset, collapsed strip layout.
// Writes measurements + screenshots to tmp/qa-nodechrome/.
//
// Usage: pnpm exec vite --port 5199 --host 127.0.0.1  (dev server must serve
// the worktree) then: node scripts/qa-nodechrome-probe.mjs
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { attachHealth } from './lib/health.mjs';
import { ensureServer } from './lib/dev-server.mjs';
const failures = [];

// Resolve the served app: with QA_URL set this validates that the server is
// serving THIS worktree (and refuses otherwise); without it, port 5199 is
// reclaimed and a dev server for this worktree is started.
const server = await ensureServer({ port: 5199, label: 'node-chrome' });
const URL = process.env.QA_URL ?? server.url;
const OUT = 'tmp/qa-runs/node-chrome/';
ownOutputDir(OUT);

const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
    args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const results = {};
const health = attachHealth(page);
const shot = async (name) => page.screenshot({ path: `${OUT}${name}.png` });

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => document.querySelectorAll('.node').length >= 4, null, { timeout: 30000 });
await page.waitForTimeout(1500);
await shot('01-boot');

async function measureConnections() {
    return page.evaluate(() => {
        const paths = [...document.querySelectorAll('[data-testid="connection"] path.path')];
        const outSockets = [
            ...document.querySelectorAll('[data-testid="output-socket"], [data-testid="collapsed-output-socket"]'),
        ];
        const inSockets = [
            ...document.querySelectorAll('[data-testid="input-socket"], [data-testid="collapsed-input-socket"]'),
        ];
        const center = (el) => {
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        };
        const outs = outSockets.map(center);
        const ins = inSockets.map(center);
        const toScreen = (pathEl, x, y) => {
            const m = pathEl.getScreenCTM ? pathEl.getScreenCTM() : pathEl.getCTM();
            const pt = new DOMPoint(x, y).matrixTransform(m);
            return { x: pt.x, y: pt.y };
        };
        const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        const nearest = (p, list) => Math.min(...list.map((q) => dist(p, q)));
        return paths.map((p) => {
            const d = p.getAttribute('d') ?? '';
            const nums = [...d.matchAll(/-?\d+\.?\d*/g)].map((m) => Number(m[0]));
            const start = toScreen(p, nums[0], nums[1]);
            const end = toScreen(p, nums[nums.length - 2], nums[nums.length - 1]);
            return {
                d: d.slice(0, 80),
                startErr: nearest(start, outs),
                endErr: nearest(end, ins),
            };
        });
    });
}

// --- create a real wire by UI drag: "entities" output -> "Entities to chamfer" input ---
const pair = await page.evaluate(() => {
    const c = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
    const outs = [...document.querySelectorAll('[data-testid="output-socket"]')].map((el) => ({
        ...c(el),
        label: el.closest('.output')?.querySelector('.output-title')?.textContent?.trim() ?? '',
    }));
    const ins = [...document.querySelectorAll('[data-testid="input-socket"]')].map((el) => ({
        ...c(el),
        label: el.parentElement?.parentElement?.textContent?.slice(0, 40)?.trim() ?? '',
    }));
    const out = outs.find((s) => s.label === 'entities');
    const inp = ins.find((s) => /Entities to chamfer/.test(s.label));
    return { out, inp, outs, ins };
});
results.pair = pair;
if (pair.out && pair.inp) {
    await page.mouse.move(pair.out.x, pair.out.y);
    await page.mouse.down();
    await page.mouse.move((pair.out.x + pair.inp.x) / 2, pair.out.y, { steps: 10 });
    await page.waitForTimeout(300);
    await page.mouse.move(pair.inp.x, pair.inp.y, { steps: 40 });
    await page.waitForTimeout(400);
    await page.mouse.up();
    await page.waitForTimeout(400);
}
results.connectionsImmediate = await measureConnections();
await page.waitForTimeout(2000);
results.connectionsSettled = await measureConnections();
await shot('02-wired');

// --- collapse the target node (sockets remount into the strip); wire must survive ---
await page.locator('.node-collapse-toggle').first().click().catch(() => {});
await page.waitForTimeout(800);
results.connectionsCollapsed = await measureConnections();
results.collapsed = await page.evaluate(() => {
    const strip = document.querySelector('[data-testid="collapsed-socket-strip"]');
    if (!strip) return null;
    const cols = (el) => {
        if (!el) return null;
        const kids = [...el.children].map((k) => {
            const r = k.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        const uniq = (vals) => [...new Set(vals.map((v) => Math.round(v)))];
        return {
            display: getComputedStyle(el).display,
            flexDirection: getComputedStyle(el).flexDirection,
            direction: getComputedStyle(el).direction,
            rowGap: getComputedStyle(el).rowGap,
            count: kids.length,
            rows: uniq(kids.map((k) => k.y)).length,
            columns: uniq(kids.map((k) => k.x)).length,
            firstColumnX: kids.length ? Math.min(...kids.map((k) => k.x)) : 0,
            lastColumnX: kids.length ? Math.max(...kids.map((k) => k.x)) : 0,
            xSpread: kids.length ? Math.max(...kids.map((k) => k.x)) - Math.min(...kids.map((k) => k.x)) : 0,
            ySpread: kids.length ? Math.max(...kids.map((k) => k.y)) - Math.min(...kids.map((k) => k.y)) : 0,
        };
    };
    const sr = strip.getBoundingClientRect();
    return {
        strip: { h: sr.height, paddingTop: getComputedStyle(strip).paddingTop, paddingLeft: getComputedStyle(strip).paddingLeft },
        inCol: cols(strip.querySelector('.collapsed-socket-inputs')),
        outCol: cols(strip.querySelector('.collapsed-socket-outputs')),
    };
});
await shot('03-collapsed-wired');

// --- expand back ---
await page.locator('.node-collapse-toggle').first().click().catch(() => {});
await page.waitForTimeout(800);
results.connectionsReexpanded = await measureConnections();

// --- typography: title weight, real Inter Bold via canvas widths, quantity font ---
results.typography = await page.evaluate(async () => {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '700 14px Inter';
    const w700 = ctx.measureText('Chamfer').width;
    ctx.font = '400 14px Inter';
    const w400 = ctx.measureText('Chamfer').width;
    const title = document.querySelector('.node-title');
    const qty = document.querySelector('input.os-param-number');
    const titleStyle = title ? getComputedStyle(title) : null;
    const qtyStyle = qty ? getComputedStyle(qty) : null;
    let loadNote = 'not-tried';
    try { await document.fonts.load('700 16px Inter'); loadNote = 'ok'; } catch { loadNote = 'NetworkError (fake-face fallback noise)'; }
    return {
        titleFontWeight: titleStyle?.fontWeight ?? null,
        titleFontFamily: titleStyle?.fontFamily ?? null,
        titleFontSize: titleStyle?.fontSize ?? null,
        fontsLoad: loadNote,
        interFaces: [...document.fonts].filter((f) => f.family.toLowerCase().includes('inter')).map((f) => `${f.weight}/${f.status}`),
        canvasW700: Math.round(w700 * 10) / 10,
        canvasW400: Math.round(w400 * 10) / 10,
        qtyFontFamily: qtyStyle?.fontFamily ?? null,
        qtyFontSize: qtyStyle?.fontSize ?? null,
        qtyFontWeight: qtyStyle?.fontWeight ?? null,
    };
});

// --- caret geometry: caret triangle vs its label ---
results.caret = await page.evaluate(() => {
    const caret = document.querySelector('.map-dropdown-icon');
    const label = document.querySelector('.map-header-title');
    if (!caret || !label) return null;
    const c = caret.getBoundingClientRect();
    const l = label.getBoundingClientRect();
    return {
        caretLeft: c.left,
        labelLeft: l.left,
        caretTransform: getComputedStyle(caret).transform,
        gap: l.left - c.right,
    };
});

const maxErr = (list) => Math.max(0, ...list.map((c) => Math.max(c.startErr, c.endErr ?? 0)));
results.summary = {
    wireFound: pair.out && pair.inp ? true : false,
    connections: results.connectionsSettled.length,
    maxConnErrImmediate: maxErr(results.connectionsImmediate),
    maxConnErrSettled: maxErr(results.connectionsSettled),
    maxConnErrCollapsed: maxErr(results.connectionsCollapsed),
    maxConnErrReexpanded: maxErr(results.connectionsReexpanded),
    titleWeight: results.typography.titleFontWeight,
    interBolderThanRegular: results.typography.canvasW700 > results.typography.canvasW400,
    qtyFont: results.typography.qtyFontFamily,
    qtySize: results.typography.qtyFontSize,
};

// --- selected connection z-index: click the source node, expect the incident edge raised ---
await page.locator('.node').first().click({ position: { x: 80, y: 12 } }).catch(() => {});
await page.waitForTimeout(350);
const selected = await page.evaluate(() => {
  const svg = document.querySelector('[data-testid="connection"]');
  return svg ? { cls: svg.className.baseVal ?? svg.getAttribute('class') ?? '', z: getComputedStyle(svg).zIndex } : null;
});
results.selectedConnection = selected;

// --- colour-coded node types (feat-02) -----------------------------------
// The canvas paints a category accent from the `data-node-category` attribute
// plus the stylesheet emitted by `src/app/ui/nodeTypeColors.ts`. Read that
// sheet back out of the page (it IS the module's map) and assert the accent of
// a Modeling node and a Utility node is painted, matches the module, and
// differs between the two categories.
async function addPaletteNodeOfCategory(category) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    await page.mouse.click(640, 420);
    await page.waitForTimeout(200);
    await page.keyboard.press('Shift+A');
    await page.waitForTimeout(700);
    const picked = await page.evaluate((cat) => {
        const rows = [...document.querySelectorAll('.palette-list [role="option"]')];
        return rows.map((row, index) => ({
            index,
            name: (row.querySelector('.palette-item-name')?.textContent ?? '').trim(),
            category: row.querySelector('[data-testid="node-palette-item-type"]')?.dataset.category ?? null,
        })).find((row) => row.category === cat) ?? null;
    }, category);
    if (!picked) {
        await page.keyboard.press('Escape');
        return null;
    }
    await page.locator('.palette-list [role="option"]').nth(picked.index).click();
    await page.waitForTimeout(900);
    return picked;
}

const readCategoryAccents = () => page.evaluate(() => {
    const sheet = document.getElementById('ns-node-category-accents');
    const css = sheet?.textContent ?? '';
    const map = {};
    for (const m of css.matchAll(/\[data-node-category="([^"]+)"\] \{ --node-category-color: (#[0-9a-fA-F]{6}); \}/g)) {
        map[m[1]] = m[2].toLowerCase();
    }
    const genericRule = /\[data-node-category\] \{[^}]*border-left: 4px solid var\(--node-category-color\)/.test(css.replace(/\s+/g, ' '));
    const nodes = [...document.querySelectorAll('.node[data-node-category]')].map((el) => {
        const cs = getComputedStyle(el);
        return {
            category: el.getAttribute('data-node-category'),
            title: (el.querySelector('.node-title')?.textContent ?? '').trim(),
            borderLeftColor: cs.borderLeftColor,
            borderLeftWidth: cs.borderLeftWidth,
            borderLeftStyle: cs.borderLeftStyle,
        };
    });
    return { hasSheet: sheet != null, genericRule, map, nodes };
});

const toHex = (rgb) => {
    const parts = (rgb.match(/[0-9.]+/g) ?? []).map(Number);
    return parts.length >= 3 ? `#${parts.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}` : null;
};

const modelingAdded = await addPaletteNodeOfCategory('Modeling');
const utilityAdded = await addPaletteNodeOfCategory('Utility');
await page.waitForTimeout(600);
const accents = await readCategoryAccents();
results.categoryAccents = { modelingAdded, utilityAdded, ...accents };
await shot('04-category-accents');

// Node titles are display names ("Instance on points"), palette names are
// identifiers ("InstanceOnPoints") — compare them squashed.
const squash = (text) => (text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const nodeOf = (category, name) => accents.nodes.find((n) => n.category === category
    && (name == null || squash(n.title) === squash(name)));
const modelingNode = modelingAdded ? nodeOf('Modeling', modelingAdded.name) : null;
const utilityNode = utilityAdded ? nodeOf('Utility', utilityAdded.name) : null;
const modelingHex = modelingNode ? toHex(modelingNode.borderLeftColor) : null;
const utilityHex = utilityNode ? toHex(utilityNode.borderLeftColor) : null;

let checks = 0;
const check = (name, ok, detail) => {
    checks += 1;
    if (!ok) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

check('Category accents: stylesheet installed', accents.hasSheet);
check('Category accents: generic [data-node-category] border rule present', accents.genericRule);
check('Category accents: stylesheet maps every category it declares',
    Object.keys(accents.map).length >= 8,
    `${Object.keys(accents.map).length} categories`);
check(`Category accents: Modeling node placed from the palette (${modelingAdded?.name ?? 'none'})`, modelingNode != null,
    modelingNode ? `"${modelingNode.title}" category=${modelingNode.category}` : 'no Modeling node on the canvas');
check(`Category accents: Utility node placed from the palette (${utilityAdded?.name ?? 'none'})`, utilityNode != null,
    utilityNode ? `"${utilityNode.title}" category=${utilityNode.category}` : 'no Utility node on the canvas');
check('Category accents: Modeling accent is painted', modelingNode != null
    && modelingNode.borderLeftStyle === 'solid' && modelingNode.borderLeftWidth === '4px'
    && modelingHex != null && modelingHex !== '#52525b',
    modelingNode ? `${modelingNode.borderLeftWidth} ${modelingNode.borderLeftStyle} ${modelingNode.borderLeftColor}` : 'no node');
check('Category accents: Utility accent is painted', utilityNode != null
    && utilityNode.borderLeftStyle === 'solid' && utilityNode.borderLeftWidth === '4px'
    && utilityHex != null && utilityHex !== '#52525b',
    utilityNode ? `${utilityNode.borderLeftWidth} ${utilityNode.borderLeftStyle} ${utilityNode.borderLeftColor}` : 'no node');
check('Category accents: Modeling accent matches nodeTypeColors',
    modelingHex != null && modelingHex === accents.map['Modeling'],
    `painted=${modelingHex} module=${accents.map['Modeling']}`);
check('Category accents: Utility accent matches nodeTypeColors',
    utilityHex != null && utilityHex === accents.map['Utility'],
    `painted=${utilityHex} module=${accents.map['Utility']}`);
check('Category accents: Modeling and Utility accents differ',
    modelingHex != null && utilityHex != null && modelingHex !== utilityHex,
    `${modelingHex} vs ${utilityHex}`);

// Frame nodes are their own node view (FrameNodeView.vue); Ctrl+G wraps the
// selection, so exercise that path and read the frame's own strip.
await page.locator('.node[data-node-category="Utility"]').first().click({ position: { x: 40, y: 10 } }).catch(() => {});
await page.locator('.node[data-node-category="Modeling"]').first().click({ position: { x: 40, y: 10 }, modifiers: ['Shift'] }).catch(() => {});
await page.waitForTimeout(250);
await page.keyboard.press('Control+g');
await page.waitForTimeout(900);
const frameAccent = await page.evaluate(() => {
    const el = document.querySelector('.frame-node[data-node-category="Frame"]');
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { category: el.getAttribute('data-node-category'), borderLeftColor: cs.borderLeftColor, borderLeftWidth: cs.borderLeftWidth, borderLeftStyle: cs.borderLeftStyle };
});
await shot('05-frame-accent');
results.categoryAccents.frame = frameAccent;
check('Category accents: frame node painted its own category accent',
    frameAccent != null && frameAccent.borderLeftStyle === 'solid' && frameAccent.borderLeftWidth === '4px'
    && toHex(frameAccent.borderLeftColor) === accents.map.Frame,
    frameAccent ? `${frameAccent.borderLeftWidth} ${frameAccent.borderLeftStyle} ${frameAccent.borderLeftColor} vs ${accents.map.Frame}` : 'no frame node created');

results.categoryAccents.summary = {
    modeling: { node: modelingNode?.title ?? null, painted: modelingHex, expected: accents.map['Modeling'] ?? null },
    utility: { node: utilityNode?.title ?? null, painted: utilityHex, expected: accents.map['Utility'] ?? null },
};

if (!pair.out || !pair.inp) check('a socket pair exists to wire', false, 'no editable socket pair found');
else check('a socket pair exists to wire', true);
check('wire endpoint error <= 5px', !(maxErr(results.connectionsSettled) > 5), `${maxErr(results.connectionsSettled)}px`);
check('title weight is 700', results.typography.titleFontWeight === '700', results.typography.titleFontWeight);
check('Inter 700 has distinct bold advances', results.typography.canvasW700 > results.typography.canvasW400);
check('quantity font is not monospace', !!results.typography.qtyFontFamily && !/mono|courier/i.test(results.typography.qtyFontFamily), results.typography.qtyFontFamily);
check('quantity size is 13px', results.typography.qtyFontSize === '13px', results.typography.qtyFontSize);
const caretE = results.caret ? Number((results.caret.caretTransform.match(/matrix\(([^)]+)\)/) || [])[1]?.split(',')[4] ?? 0) : 0;
check('caret translateX >= 2px', caretE >= 2, `${caretE}px`);
check('collapsed input sockets are a grid', results.collapsed?.inCol?.display === 'grid', results.collapsed?.inCol?.display);
check('collapsed input rows <= 3', !(results.collapsed?.inCol?.rows > 3), `${results.collapsed?.inCol?.rows}`);
check('collapsed input sockets overflow into a column', (results.collapsed?.inCol?.columns ?? 0) >= 2, `${results.collapsed?.inCol?.columns}`);
check('collapsed output columns grow leftwards', results.collapsed?.outCol?.direction === 'rtl', results.collapsed?.outCol?.direction);
check('collapsed strip height <= 52px', !(results.collapsed?.strip?.h > 52), `${results.collapsed?.strip?.h}px`);
check('selected connection is raised', !!selected && /connection-node-selected/.test(selected.cls) && Number(selected.z) > -5,
    JSON.stringify(selected));
check('no console errors', health.consoleErrors.length === 0, health.consoleErrors.slice(0, 3).join(' | '));
check('no page errors', health.pageErrors.length === 0, health.pageErrors.slice(0, 3).join(' | '));
results.checks = { total: checks, failed: failures.length };
results.failures = failures;
writeFileSync(`${OUT}results.json`, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.summary, null, 2));
console.log(`\n${checks - failures.length}/${checks} checks passed. Results: ${OUT}results.json`);
if (failures.length) { console.error('NODE-CHROME FAIL:', failures.join(' | ')); process.exitCode = 1; }
else console.log('NODE-CHROME PASS');
await browser.close();
