#!/usr/bin/env node
// Math expression field check (permanent harness, qa:math-field).
//
// The math node's field is one representation (Desmos-style): the box is
// always the typeset formula — idle KaTeX, and a structured MathLive
// <math-field> editor while editing. There is no textarea and no raw-source
// text layer: clicking the idle field mounts the lazy-loaded MathLive
// element inside the host div [data-testid="math-field-source"] (the element
// itself carries data-testid="math-field-element"), seeded with LaTeX
// from the parsed AST; every structured edit reads LaTeX back and
// recompiles the node before any commit key. This harness drives the real
// app end to end:
//
//   1. open the real Add-node palette (Shift+A), search "math", insert
//      "Math expression" — no test hooks, no direct node creation;
//   2. click the field and drive the REAL widget: trusted keyboard input
//      for simple characters/templates (a typed "(" must insert a visible
//      paren template immediately), then evaluate-driven seeding of a full
//      expression through the element API
//      (mf.setValue(latex) +
//      an 'input' event), Enter, and assert the idle effect: KaTeX sqrt +
//      fraction in the field itself, no separate `.math-preview`;
//   3. re-edit: keyboard-clear and type, then reseed, asserting the node
//      source already follows the draft BEFORE Enter (live compile), the
//      widget is focused, and no visible element paints the source string;
//   4. Enter commits; the field re-typesets with no editable layer;
//   5. placeholder fragment (the structured editor's equivalent of an
//      invalid draft — `sqrt(x^` cannot be typed): seed
//      ['sqrt',['Power','x','placeholder']] + input, assert the node source
//      keeps the last convertible value with no error region, even after
//      Enter; completing the fragment then commits. NOTE: the old
//      committed-invalid section depended on typing invalid text and
//      committing it; a structured editor has no equivalent path, so that
//      section is replaced by this placeholder flow (no graph-loaded
//      invalid fixture existed in the old harness to preserve);
//   6. node chrome: return socket position/label, title typography,
//      collapse behaviour, quantity type propagation through a real wire
//      drag, copy/paste, disconnect retyping;
//   7. title rename chrome and the help/docs panel;
//   8. fail on any console error / page error.
//
// The harness is plain .mjs run by node and cannot import the app's TS
// converters, so the LaTeX literals it seeds are inlined below. The
// canonical source text the converter produces (astToSourceText) spaces
// operators, e.g. `sqrt(x ^ 2 + y ^ 2) / PI` — node-source lookups use
// that canonical form, not the compact user-typed form.
//
// Dev server: ensureServer owns port 5232 (reclaims it and boots this
// worktree's vite when QA_URL is unset; an explicit QA_URL must serve THIS
// worktree, verified via /__qa-identity — see qa/harness/lib/dev-server.mjs).
// Report + screenshots: tmp/qa-runs/math-field/.
//
// Usage: pnpm qa:math-field
//        QA_URL=http://127.0.0.1:5232/onshape-node-editor/ pnpm qa:math-field
import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { ensureServer } from './lib/dev-server.mjs';

const server = await ensureServer({ port: 5232, label: 'math-field' });
const URL = server.url;

const OUT = 'tmp/qa-runs/math-field/';
// Canonical source text for sqrt(x^2+y^2)/PI after the LaTeX round-trip
// (astToSourceText spacing; the PI symbol travels as \pi in LaTeX).
const EXPRESSION_SOURCE = 'sqrt(x ^ 2 + y ^ 2) / PI';
const LATEX_SQRT_DIV_PI = '\\frac{\\sqrt{x^{2}+y^{2}}}{\\pi}';
const LATEX_PLACEHOLDER_SQRT = '\\sqrt{x^{\\placeholder{}}}';
const LATEX_SQRT_X2 = '\\sqrt{x^{2}}';
const LATEX_X_TIMES_2 = 'x\\cdot 2';
const LATEX_5MM = '5\\,\\mathrm{millimeter}';
const SOURCE_5MM = '5 millimeter';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const checks = [];
function check(name, ok, detail = '') {
    const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`;
    console.log(line);
    checks.push({ name, ok: !!ok, detail: String(detail) });
    if (!ok) failures.push(name);
    return ok;
}

ownOutputDir(OUT);

const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
    args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });

const consoleErrors = [];
page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

/**
 * Read one math node's field state from the live page.
 *
 * Editing probes are MathLive-shaped: the element inside the
 * [data-testid="math-field-source"] host, its LaTeX value
 * (getValue('latex') — editable fields have no MathJSON output format), and focus
 * (document.activeElement is the element, or a shadow-DOM descendant is).
 * Node-source probes read the editor node by id (falling back to the
 * first math-expression node) because the source lives in data, not in
 * any painted text. `paintedSource` scans text nodes in the field (and
 * the whole document as a safety net) for the current source string on
 * elements that actually paint, skipping KaTeX's clipped MathML copy.
 */
const readField = (nodeId = null) =>
    page.evaluate((nid) => {
        const parse = (value) => {
            const m = /rgba?\(([^)]+)\)/.exec(value ?? '');
            if (!m) return null;
            const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
            return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
        };
        const rectOf = (el) => {
            if (el == null) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        const paints = (el) => {
            if (el == null) return false;
            for (let cur = el; cur != null; cur = cur.parentElement) {
                const style = getComputedStyle(cur);
                if (style.display === 'none' || style.visibility === 'hidden') return false;
                if (Number(style.opacity) <= 0.05) return false;
                if (style.clipPath != null && style.clipPath !== 'none') return false;
                if (style.clip != null && style.clip !== 'auto' && style.clip !== '') return false;
                if (style.overflow === 'hidden' && cur.clientWidth <= 1 && cur.clientHeight <= 1) return false;
            }
            const color = parse(getComputedStyle(el).color);
            if (color == null || color.a <= 0.05) return false;
            const r = el.getBoundingClientRect();
            return r.width > 1 && r.height > 1;
        };
        const scan = (root, needle) => {
            const hits = [];
            if (!needle) return hits;
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const node = walker.currentNode;
                const el = node.parentElement;
                if (el == null) continue;
                if (!(node.nodeValue ?? '').includes(needle)) continue;
                if (el.closest('.katex-mathml') != null) continue;
                if (!paints(el)) continue;
                hits.push({
                    tag: el.tagName.toLowerCase(),
                    cls: el.className?.toString?.() ?? '',
                    text: (node.nodeValue ?? '').trim().slice(0, 60),
                });
            }
            return hits;
        };
        const tryGet = (fn) => {
            try { return fn(); } catch { return null; }
        };

        // NodeOrderKeeper reorders DOM on selection, so an unscoped first
        // match is not a stable node identity. Callers that know the node
        // id pass it and read scoped to that node.
        const node = nid != null
            ? document.querySelector(`[data-testid="math-expression-node"][data-node-id="${nid}"]`)
            : document.querySelector('[data-testid="math-expression-node"]');
        const field = node?.querySelector('[data-testid="math-field"]');
        if (field == null || node == null) return null;
        const host = field.querySelector('[data-testid="math-field-source"]');
        const mf = field.querySelector('[data-testid="math-field-element"]');
        const idle = field.querySelector('[data-testid="math-field-rendered"]');
        const editorNode = (window.editor?.getNodes?.() ?? []).find(
            (n) => (nid != null ? n.id === nid : n.type === 'math-expression'),
        );
        const nodeSource = editorNode?.source ?? null;
        const mfFocused = mf != null &&
            (document.activeElement === mf || mf.shadowRoot?.activeElement != null);

        return {
            hasField: true,
            previews: document.querySelectorAll('.math-preview').length,
            // Idle field (committed formula).
            katex: field.querySelectorAll('.katex').length,
            sqrt: field.querySelectorAll('.katex .sqrt').length,
            frac: field.querySelectorAll('.katex .mfrac').length,
            idleLabel: idle?.getAttribute('aria-label') ?? null,
            // Editing state (MathLive element inside the source host).
            editing: host != null,
            mfPresent: mf != null,
            mfTestId: mf?.getAttribute('data-testid') ?? null,
            mfInsideHost: host != null && mf != null && host.contains(mf),
            mfLatexValue: mf == null ? null : tryGet(() => mf.getValue('latex')),
            mfLatex: mf == null ? null : tryGet(() => mf.getValue()),
            mfShadowText: mf?.shadowRoot?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? null,
            mfFocused,
            focusedTestId: document.activeElement?.getAttribute?.('data-testid') ?? null,
            focusedNodeId: document.activeElement?.closest?.('[data-node-id]')?.getAttribute('data-node-id') ?? null,
            // Node data (the source of truth the widget recompiles).
            nodeSource,
            nodeIsValid: editorNode?.isValid ?? null,
            errorText: node.querySelector('[data-testid="math-error"]')?.textContent?.trim() ?? null,
            fieldInvalid: field.classList.contains('invalid'),
            editingClass: field.classList.contains('editing'),
            // Any visible element painting the raw source characters.
            paintedSource: scan(field, nodeSource),
            paintedSourceAnywhere: scan(document.body, nodeSource),
            fieldRect: rectOf(field),
            mfRect: rectOf(mf),
            nodeWidth: node.getBoundingClientRect().width,
            nodeRight: node.getBoundingClientRect().right,
            fieldRight: field.getBoundingClientRect().right,
            fieldWidth: field.getBoundingClientRect().width,
        };
    }, nodeId);

/** Click a node's idle field and wait for the MathLive element to mount.
 *  dispatchEvent, not a coordinate click: the button's own children (KaTeX
 *  spans, or the placeholder span on a blank node) sit at the click point
 *  and Playwright's hit-target check rightly refuses — the click event
 *  itself is what beginEdit listens for (same technique as section 7). */
const openEditorFor = async (nodeLocator) => {
    await nodeLocator.locator('[data-testid="math-field-rendered"]').dispatchEvent('click');
    await nodeLocator.locator('[data-testid="math-field-element"]').waitFor({ state: 'visible', timeout: 10000 });
    await sleep(300);
};

/** Seed the widget through its LaTeX element API, as a structured edit. */
const seedLatex = async (nodeLocator, latex) => {
    await nodeLocator.locator('[data-testid="math-field-element"]').evaluate((el, tex) => {
        el.setValue(tex);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    }, latex);
    await sleep(350);
};

/** Open a node's editor, seed LaTeX, and commit with Enter. */
const typeInto = async (nodeLocator, latex) => {
    await openEditorFor(nodeLocator);
    await seedLatex(nodeLocator, latex);
    await page.keyboard.press('Enter');
    await sleep(400);
};

/** Clear the widget content with trusted keyboard (select-all + delete). */
const clearViaKeyboard = async () => {
    await page.keyboard.press('Control+A');
    await sleep(150);
    await page.keyboard.press('Backspace');
    await sleep(250);
};

try {
    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelectorAll('.node').length > 0, null, { timeout: 30000 });
    await sleep(800);
    await shot('01-canvas');

    // 1. Real palette: Shift+A → search → click "Math expression".
    await page.keyboard.press('Escape');
    await page.mouse.click(700, 500);
    await page.keyboard.press('Shift+A');
    const palette = page.locator('.palette[role="dialog"]');
    await palette.waitFor({ state: 'visible', timeout: 10000 });
    const search = page.locator('.palette-search');
    await search.fill('math');
    const item = page.locator('.palette-item', { hasText: 'Math expression' }).first();
    await item.waitFor({ state: 'visible', timeout: 5000 });
    check('palette lists "Math expression"', (await item.count()) > 0, await item.innerText().catch(() => ''));
    await item.click();
    await palette.waitFor({ state: 'hidden', timeout: 10000 });

    const mathNode = page.locator('[data-testid="math-expression-node"]').first();
    await mathNode.waitFor({ state: 'visible', timeout: 10000 });
    check('math node created through the real palette', (await mathNode.count()) === 1);
    await shot('02-node-added');

    // 2. Click the idle field: the structured editor mounts, seeded empty.
    //    Trusted keyboard drives simple characters/templates; the full
    //    expression is seeded through the LaTeX element API. Enter
    //    commits and the field re-typesets (KaTeX) in place.
    await openEditorFor(mathNode);

    let state = await readField();
    check(
        'clicking the idle field mounts the MathLive element inside the source host',
        state?.mfPresent === true && state?.mfTestId === 'math-field-element' && state?.mfInsideHost === true,
        JSON.stringify({ mfPresent: state?.mfPresent, mfTestId: state?.mfTestId, insideHost: state?.mfInsideHost }),
    );
    check(
        'the math-field element is focused while editing (caret lives in the widget)',
        state?.mfFocused === true && state?.focusedTestId === 'math-field-element',
        JSON.stringify({ mfFocused: state?.mfFocused, focusedTestId: state?.focusedTestId }),
    );

    // Trusted keyboard: a digit, an operator, then "(" — which must insert
    // a visible paren template immediately, not wait for a closing paren.
    await page.keyboard.type('2');
    await sleep(300);
    state = await readField();
    check(
        'trusted keyboard input reaches the widget and recompiles the node before Enter',
        state?.editing === true &&
            (state?.mfLatex ?? '').includes('2') &&
            state?.nodeSource === '2',
        JSON.stringify({ latex: state?.mfLatex, nodeSource: state?.nodeSource }),
    );
    await page.keyboard.type('+');
    await sleep(200);
    await page.keyboard.type('(');
    await sleep(300);
    state = await readField();
    check(
        'typing "(" inserts a visible paren template immediately',
        (state?.mfLatex ?? '').includes('2+') &&
            ((state?.mfLatex ?? '').includes('\\left(') || (state?.mfShadowText ?? '').includes('(')),
        JSON.stringify({ latex: state?.mfLatex, shadowText: state?.mfShadowText }),
    );
    check(
        'keyboard editing still has the widget focused with the caret inside it',
        state?.mfFocused === true && state?.editing === true,
        JSON.stringify({ mfFocused: state?.mfFocused, editing: state?.editing }),
    );

    // Clear by keyboard, then seed the full expression via LaTeX.
    await clearViaKeyboard();
    await seedLatex(mathNode, LATEX_SQRT_DIV_PI);
    state = await readField();
    check(
        'LaTeX seeding recompiles the node source before Enter (live structured edit)',
        state?.editing === true && state?.nodeSource === EXPRESSION_SOURCE,
        JSON.stringify({ editing: state?.editing, nodeSource: state?.nodeSource }),
    );
    check(
        'seeded widget value carries the sqrt/fraction structure',
        /sqrt/.test(state?.mfLatexValue ?? '') &&
            /frac/.test(state?.mfLatexValue ?? '') &&
            ((state?.mfLatex ?? '').includes('\\sqrt') || (state?.mfLatex ?? '').includes('\\frac')),
        JSON.stringify({ latexValue: (state?.mfLatexValue ?? '').slice(0, 120), latex: state?.mfLatex }),
    );
    check(
        'no visible element paints the source string while editing',
        (state?.paintedSource?.length ?? -1) === 0 && (state?.paintedSourceAnywhere?.length ?? -1) === 0,
        JSON.stringify({ field: state?.paintedSource?.slice(0, 2), page: state?.paintedSourceAnywhere?.slice(0, 2) }),
    );

    await page.keyboard.press('Enter');
    await sleep(400);

    state = await readField();
    check('rendered field shows a KaTeX formula after Enter', state != null && state.katex > 0, JSON.stringify({ katex: state?.katex }));
    check('rendered field contains a KaTeX square root', state != null && state.sqrt > 0, `sqrt=${state?.sqrt}`);
    check('rendered field contains a KaTeX fraction', state != null && state.frac > 0, `frac=${state?.frac}`);
    check('no separate .math-preview block below the field', state != null && state.previews === 0, `found=${state?.previews}`);
    check('editing ended and the field is typeset again', state != null && !state.editing && !state.mfPresent, JSON.stringify({ editing: state?.editing, mfPresent: state?.mfPresent }));
    check('idle field is labelled with the source', state?.idleLabel?.includes(EXPRESSION_SOURCE) === true, state?.idleLabel ?? '');
    check('focus returned to the rendered field after Enter', state?.focusedTestId === 'math-field-rendered', state?.focusedTestId ?? '');
    const widthAfterRender = state?.nodeWidth ?? 0;
    check(
        'node card has a non-zero width and contains the field',
        (state?.nodeWidth ?? 0) > 150 && (state?.fieldWidth ?? 0) > 0 && (state?.fieldRight ?? 0) <= (state?.nodeRight ?? -1) + 1,
        JSON.stringify({ node: state?.nodeWidth, field: state?.fieldWidth, fieldRight: state?.fieldRight, nodeRight: state?.nodeRight }),
    );
    await shot('03-rendered');

    // 3. Re-edit: the widget is seeded from the committed formula, trusted
    //    keyboard changes recompile the draft live (before Enter) and keep
    //    focus inside the widget; reseeding restores the full expression.
    await openEditorFor(mathNode);
    state = await readField();
    check(
        're-editing mounts the widget seeded with the committed formula',
        state?.mfPresent === true &&
            /sqrt/.test(state?.mfLatexValue ?? '') &&
            ((state?.mfLatex ?? '').includes('\\sqrt') || (state?.mfLatex ?? '').includes('\\frac')),
        JSON.stringify({ latexValue: (state?.mfLatexValue ?? '').slice(0, 120), latex: state?.mfLatex }),
    );
    check(
        're-edit keeps the widget focused',
        state?.mfFocused === true && state?.focusedTestId === 'math-field-element',
        JSON.stringify({ mfFocused: state?.mfFocused, focusedTestId: state?.focusedTestId }),
    );

    await clearViaKeyboard();
    await page.keyboard.type('2');
    await sleep(300);
    state = await readField();
    check(
        'live draft before Enter: typed keyboard input has already recompiled the node',
        state?.editing === true && state?.nodeSource === '2' && (state?.mfLatex ?? '').includes('2'),
        JSON.stringify({ editing: state?.editing, nodeSource: state?.nodeSource, latex: state?.mfLatex }),
    );
    check(
        'live draft before Enter: widget value follows the typed draft (LaTeX)',
        /2/.test(state?.mfLatexValue ?? ''),
        JSON.stringify({ latexValue: state?.mfLatexValue }),
    );
    check(
        'live draft before Enter: caret visibility is focus inside the widget after typing',
        state?.mfFocused === true,
        JSON.stringify({ mfFocused: state?.mfFocused, focusedTestId: state?.focusedTestId }),
    );

    await clearViaKeyboard();
    await seedLatex(mathNode, LATEX_SQRT_DIV_PI);
    const liveState = await readField();
    check(
        'live draft before Enter: seeded sqrt + fraction is compiled into the node (still editing)',
        liveState?.editing === true && liveState?.nodeSource === EXPRESSION_SOURCE,
        JSON.stringify({ editing: liveState?.editing, nodeSource: liveState?.nodeSource }),
    );
    check(
        'live draft before Enter: widget typesets the draft (sqrt/fraction in its value)',
        /sqrt/.test(liveState?.mfLatexValue ?? '') &&
            ((liveState?.mfLatex ?? '').includes('\\sqrt') && (liveState?.mfLatex ?? '').includes('\\frac')),
        JSON.stringify({ latexValue: (liveState?.mfLatexValue ?? '').slice(0, 120), latex: liveState?.mfLatex }),
    );
    check(
        'live draft before Enter: no visible element paints the source string (field or page)',
        (liveState?.paintedSource?.length ?? -1) === 0 && (liveState?.paintedSourceAnywhere?.length ?? -1) === 0,
        JSON.stringify({ field: liveState?.paintedSource?.slice(0, 2), page: liveState?.paintedSourceAnywhere?.slice(0, 2) }),
    );
    check(
        'live draft before Enter: the widget element sits inside the field box',
        liveState?.mfRect != null && liveState?.fieldRect != null &&
            liveState.mfRect.width > 0 &&
            liveState.mfRect.left >= liveState.fieldRect.left - 1 &&
            liveState.mfRect.right <= liveState.fieldRect.right + 1,
        JSON.stringify({ mf: liveState?.mfRect, field: liveState?.fieldRect }),
    );
    check('editing does not resize the node card', Math.abs((liveState?.nodeWidth ?? 0) - widthAfterRender) <= 1, JSON.stringify({ before: widthAfterRender, editing: liveState?.nodeWidth }));
    await shot('04-editing-live');

    // 4. Enter commits; the field is typeset with no editable layer left.
    await page.keyboard.press('Enter');
    await sleep(400);
    state = await readField();
    check('Enter commits and re-typesets the formula in the same field', state != null && state.katex > 0 && !state.editing && !state.mfPresent, JSON.stringify({ katex: state?.katex, editing: state?.editing, mfPresent: state?.mfPresent }));
    check('fraction and sqrt survive the edit round-trip', (state?.frac ?? 0) > 0 && (state?.sqrt ?? 0) > 0, JSON.stringify({ frac: state?.frac, sqrt: state?.sqrt }));
    check('commit leaves no editable layer and no painted source', !state?.mfPresent && (state?.paintedSourceAnywhere?.length ?? -1) === 0, JSON.stringify(state?.paintedSourceAnywhere?.slice(0, 3)));
    check('focus returned to the rendered field after Enter', state?.focusedTestId === 'math-field-rendered', state?.focusedTestId ?? '');
    check('still no separate .math-preview block', state != null && state.previews === 0, `found=${state?.previews}`);
    check('render round-trip leaves the node size unchanged', Math.abs((state?.nodeWidth ?? 0) - widthAfterRender) <= 1, JSON.stringify({ before: widthAfterRender, after: state?.nodeWidth }));
    await shot('05-rendered-again');

    // 5. Node chrome: the return port is at the node's top-right (the
    //    Onshape position), the title uses the 14px/700 sans title scale, the
    //    port survives collapse, and a connected quantity producer retypes
    //    the return socket instead of leaving it 'unknown'.
    const nodeChrome = await page.evaluate(() => {
        const node = document.querySelector('[data-testid="math-expression-node"]');
        if (node == null) return null;
        const rect = node.getBoundingClientRect();
        const socketHost = node.querySelector('[data-testid="math-return-socket"]');
        const socketEl = socketHost?.querySelector('.socket') ?? socketHost;
        const socket = socketEl?.getBoundingClientRect();
        const field = node.querySelector('[data-testid="math-field"]')?.getBoundingClientRect();
        const rows = [...node.querySelectorAll('.math-socket-row')].map((el) => {
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
        });
        const label = node.querySelector('.math-output-label');
        const readFont = (el) => {
            if (el == null) return null;
            const cs = getComputedStyle(el);
            return { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight };
        };
        return {
            node: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
            socket: socket ? { left: socket.left, top: socket.top, right: socket.right, bottom: socket.bottom, cx: socket.left + socket.width / 2, cy: socket.top + socket.height / 2 } : null,
            field: field ? { top: field.top, bottom: field.bottom, left: field.left, right: field.right } : null,
            rows,
            label: label?.textContent?.trim() ?? null,
            mathTitle: readFont(document.querySelector('[data-testid="math-title"]')),
            normalTitle: readFont(document.querySelector('.node .ns-dialog-title')),
        };
    });
    const socketNearRight = nodeChrome?.socket != null &&
        Math.abs(nodeChrome.socket.right - nodeChrome.node.right) <= 8;
    check(
        'return socket hugs the node\'s right edge',
        socketNearRight,
        JSON.stringify({ socketRight: nodeChrome?.socket?.right, nodeRight: nodeChrome?.node?.right }),
    );
    check(
        'return socket is in the top-right (above the formula field)',
        nodeChrome?.socket != null && nodeChrome.field != null &&
            nodeChrome.socket.bottom <= nodeChrome.field.top + 1 &&
            nodeChrome.socket.top - nodeChrome.node.top <= 60,
        JSON.stringify({ offsetTop: nodeChrome?.socket != null ? nodeChrome.socket.top - nodeChrome.node.top : null, socketBottom: nodeChrome?.socket?.bottom, fieldTop: nodeChrome?.field?.top }),
    );
    check('return socket label reads "return"', nodeChrome?.label === 'return', nodeChrome?.label ?? 'null');
    check(
        'input socket rows sit below the field and do not overlap it',
        nodeChrome != null && nodeChrome.field != null && nodeChrome.rows.length > 0 &&
            nodeChrome.rows.every((r) => r.top >= nodeChrome.field.bottom - 1),
        JSON.stringify({ rows: nodeChrome?.rows, field: nodeChrome?.field }),
    );

    const fontMatches = nodeChrome?.mathTitle != null && nodeChrome?.normalTitle != null &&
        nodeChrome.mathTitle.fontSize === nodeChrome.normalTitle.fontSize &&
        nodeChrome.mathTitle.fontWeight === nodeChrome.normalTitle.fontWeight &&
        nodeChrome.mathTitle.fontFamily === nodeChrome.normalTitle.fontFamily;
    check(
        'math title typography matches a normal node title',
        fontMatches,
        JSON.stringify({ math: nodeChrome?.mathTitle, normal: nodeChrome?.normalTitle }),
    );
    check(
        'math title is 14px/700 sans, not monospace',
        nodeChrome?.mathTitle?.fontSize === '14px' &&
            nodeChrome?.mathTitle?.fontWeight === '700' &&
            !/mono|Menlo|Consolas/i.test(nodeChrome?.mathTitle?.fontFamily ?? ''),
        JSON.stringify(nodeChrome?.mathTitle),
    );

    // Collapsed: the port remains, the title stays the typeset expression.
    await page.locator('[data-testid="math-expression-node"] .math-toggle').first().click();
    await sleep(300);
    const collapsedChrome = await page.evaluate(() => {
        const node = document.querySelector('[data-testid="math-expression-node"]');
        if (node == null) return null;
        const rect = node.getBoundingClientRect();
        const socketHost = node.querySelector('[data-testid="math-return-socket"]');
        const socketEl = socketHost?.querySelector('.socket') ?? socketHost;
        const socket = socketEl?.getBoundingClientRect();
        return {
            field: node.querySelector('[data-testid="math-field"]') != null,
            socketVisible: socket != null && socket.width > 0 && socket.height > 0,
            socket: socket ? { right: socket.right, top: socket.top } : null,
            node: { right: rect.right, top: rect.top },
            title: node.querySelector('[data-testid="math-title"]')?.textContent?.trim() ?? null,
            titleFontSize: getComputedStyle(node.querySelector('[data-testid="math-title"]')).fontSize,
        };
    });
    check(
        'collapsed node keeps the return socket visible at the top-right',
        collapsedChrome != null && collapsedChrome.field === false && collapsedChrome.socketVisible &&
            Math.abs((collapsedChrome.socket?.right ?? -99) - (collapsedChrome.node?.right ?? -98)) <= 10 &&
            (collapsedChrome.socket?.top ?? 9999) - (collapsedChrome.node?.top ?? 0) <= 60,
        JSON.stringify(collapsedChrome),
    );
    check(
        'collapsed title carries the LaTeX expression at 14px',
        collapsedChrome?.title?.includes('\\pi') === true && collapsedChrome?.titleFontSize === '14px',
        JSON.stringify({ title: collapsedChrome?.title, fontSize: collapsedChrome?.titleFontSize }),
    );
    await page.locator('[data-testid="math-expression-node"] .math-toggle').first().click();
    await sleep(300);
    await shot('06-chrome');

    // 6. Type propagation through a real wire: quantity producer `5 mm` into
    //    `x * 2` must turn the return socket type from 'return' (unknown) into
    //    ValueWithUnits. Nodes are added through the real palette and their
    //    sources seeded through the LaTeX element API (a Quantity for
    //    `5 mm`, whose canonical source text is `5 millimeter`).
    const addMathAt = async (x, y) => {
        await page.mouse.click(x, y);
        await page.keyboard.press('Shift+A');
        const p = page.locator('.palette[role="dialog"]');
        await p.waitFor({ state: 'visible', timeout: 10000 });
        await page.locator('.palette-search').fill('math');
        const item = page.locator('.palette-item', { hasText: 'Math expression' }).first();
        await item.waitFor({ state: 'visible', timeout: 5000 });
        await item.click();
        await p.waitFor({ state: 'hidden', timeout: 10000 });
        await sleep(400);
    };

    await addMathAt(1080, 380);
    // Locate by source (paint order is owned by NodeOrderKeeper, so DOM
    // order is not creation order). A freshly added node has an empty title.
    const bySource = (source) =>
        page
            .locator('[data-testid="math-expression-node"]')
            .filter({ has: page.locator(`[data-testid="math-title"][title="${source}"]`) })
            .first();
    const blankMathNode = () =>
        page
            .locator('[data-testid="math-expression-node"]')
            .filter({ has: page.locator('[data-testid="math-title"][title=""]') })
            .first();
    const producerBlank = blankMathNode();
    await producerBlank.waitFor({ state: 'visible', timeout: 5000 });
    await typeInto(producerBlank, LATEX_5MM);
    const producer = bySource(SOURCE_5MM);
    await producer.waitFor({ state: 'visible', timeout: 5000 });

    await addMathAt(320, 660);
    const consumerBlank = blankMathNode();
    await consumerBlank.waitFor({ state: 'visible', timeout: 5000 });
    await typeInto(consumerBlank, LATEX_X_TIMES_2);
    const consumer = bySource('x * 2');
    await consumer.waitFor({ state: 'visible', timeout: 5000 });
    await shot('07-type-before');

    const before = await consumer.evaluate((el) => {
        const socket = el.querySelector('[data-testid="math-return-socket"] .socket');
        return { returnLabel: socket?.getAttribute('title') ?? null };
    });
    check('return socket starts untyped (label "return", not a type)', before.returnLabel === 'return', JSON.stringify(before));

    // Real drag: producer.return -> consumer.x. Both ports are live DOM;
    // aim at the socket component wrapper (the inner rect is 7px) and add a
    // mid-flight step, matching the other harness wire drags.
    const outBox = await producer.locator('[data-testid="math-return-socket"] .socket').boundingBox();
    const inBox = await consumer.locator('[data-testid="math-input-socket-x"] .socket').boundingBox();
    check('both quantity wire endpoints are on screen', outBox != null && inBox != null, JSON.stringify({ outBox, inBox }));
    const connectionsBefore = await page.evaluate(() => window.editor.getConnections().length);
    const producerBoxBefore = await producer.boundingBox();
    if (outBox != null && inBox != null) {
        const from = { x: outBox.x + outBox.width / 2, y: outBox.y + outBox.height / 2 };
        const to = { x: inBox.x + inBox.width / 2, y: inBox.y + inBox.height / 2 };
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await sleep(150);
        await page.mouse.move(from.x + 40, from.y, { steps: 10 });
        await sleep(200);
        await page.mouse.move(to.x, to.y, { steps: 40 });
        await sleep(350);
        await page.mouse.up();
        await sleep(800);
    }
    const producerBoxAfter = await producer.boundingBox();
    check(
        'wiring by real pointer drag does not translate the math node',
        producerBoxBefore != null &&
            producerBoxAfter != null &&
            Math.abs(producerBoxBefore.x - producerBoxAfter.x) < 1 &&
            Math.abs(producerBoxBefore.y - producerBoxAfter.y) < 1,
        JSON.stringify({ before: producerBoxBefore, after: producerBoxAfter }),
    );
    // No API fallback: a synthetic drag that misses is the exact regression
    // this check exists to catch (the socket listener must survive the
    // pointerdown and the node must not follow the pointer).
    check(
        'a quantity producer is wired into the consumer input by pointer drag',
        (await page.evaluate(() => window.editor.getConnections().length)) > connectionsBefore,
        'via drag',
    );
    await shot('08-type-connected');

    const propagated = await page.evaluate((source5mm) => {
        const nodes = window.editor?.getNodes?.() ?? [];
        const consumerNode = nodes.find((n) => n.source === 'x * 2');
        const producerNode = nodes.find((n) => n.source === source5mm);
        return {
            connections: window.editor?.getConnections?.().length ?? null,
            producerType: producerNode?.getReturnType?.() ?? producerNode?.outputs?.return?.socket?.valueType ?? null,
            binding: consumerNode?.bindings?.x ?? null,
            returnType: consumerNode?.getReturnType?.() ?? consumerNode?.outputs?.return?.socket?.valueType ?? null,
        };
    }, SOURCE_5MM);
    propagated.returnLabel = await consumer
        .locator('[data-testid="math-return-socket"] .socket')
        .getAttribute('title');
    check(
        'connecting a quantity binds the input variable type',
        propagated.binding != null && propagated.binding.name === 'ValueWithUnits',
        JSON.stringify(propagated.binding),
    );
    check(
        'return socket type is ValueWithUnits after the quantity connection',
        propagated.returnType != null && propagated.returnType.name === 'ValueWithUnits',
        JSON.stringify(propagated.returnType),
    );
    check(
        'rendered return socket type label is not "unknown"',
        propagated.returnLabel != null && propagated.returnLabel !== 'return' && /ValueWithUnits/.test(propagated.returnLabel),
        propagated.returnLabel ?? 'null',
    );
    const typedSocket = await consumer
        .locator('[data-testid="math-return-socket"] .socket')
        .evaluate((el) => ({ color: getComputedStyle(el).backgroundColor, title: el.getAttribute('title') }));
    check(
        'typed return socket paints the quantity colour (amber)',
        typedSocket.color === 'rgb(229, 169, 61)',
        JSON.stringify(typedSocket),
    );

    // Collapsed: the port must stay visible and keep the propagated type.
    await consumer.locator('.math-toggle').click();
    await sleep(450);
    const collapsedTyped = await consumer.evaluate((el) => {
        const socket = el.querySelector('[data-testid="math-return-socket"] .socket');
        const node = el.getBoundingClientRect();
        const rect = socket?.getBoundingClientRect();
        return {
            field: el.querySelector('[data-testid="math-field"]') != null,
            socketTitle: socket?.getAttribute('title') ?? null,
            socketVisible: rect != null && rect.width > 0 && rect.height > 0,
            nodeHeight: Math.round(node.height),
        };
    });
    check(
        'collapsed math node keeps the typed return socket at the top-right',
        collapsedTyped.field === false &&
            collapsedTyped.socketVisible &&
            /ValueWithUnits/.test(collapsedTyped.socketTitle ?? ''),
        JSON.stringify(collapsedTyped),
    );
    check(
        'collapsed math node stays compact (<= 60px tall)',
        collapsedTyped.nodeHeight > 0 && collapsedTyped.nodeHeight <= 60,
        `height=${collapsedTyped.nodeHeight}`,
    );
    await consumer.locator('.math-toggle').click();
    await sleep(450);

    // Copy/paste: source and the propagated type binding must survive.
    // Select from the return-row label: the title is a rename target now (a
    // click there opens the inline editor), so it can no longer double as the
    // selection click this check uses.
    await consumer.locator('.math-output-label').click();
    await page.keyboard.press('Control+c');
    await sleep(250);
    await page.mouse.click(900, 850);
    await page.keyboard.press('Control+v');
    await sleep(700);
    const pasted = await page.evaluate(() => {
        const nodes = window.editor.getNodes().filter((n) => n.source === 'x * 2');
        const last = nodes[nodes.length - 1];
        return {
            count: nodes.length,
            id: last?.id ?? null,
            binding: last?.bindings?.x ?? null,
            returnType: last?.getReturnType?.() ?? null,
        };
    });
    check(
        'copy/paste preserves the math source and propagated return type',
        pasted.count === 2 &&
            pasted.binding?.name === 'ValueWithUnits' &&
            pasted.returnType?.name === 'ValueWithUnits',
        JSON.stringify(pasted),
    );
    if (pasted.id != null) {
        await page.evaluate(async (id) => {
            for (const c of window.editor.getConnections()) {
                if (c.source === id || c.target === id) await window.editor.removeConnection(c.id);
            }
            await window.editor.removeNode(id);
        }, pasted.id);
        await sleep(300);
    }

    // A live source edit retypes the wire: 5 mm -> 2 must flip the consumer
    // from ValueWithUnits to number, and back again. Locate the producer by
    // its node id because NodeOrderKeeper may reorder the DOM after selection.
    const producerId = await page.evaluate(
        (source) => window.editor.getNodes().find((n) => n.source === source)?.id ?? null,
        SOURCE_5MM,
    );
    const producerNode = page.locator(`[data-testid="math-expression-node"][data-node-id="${producerId}"]`);
    await typeInto(producerNode, '2');
    await sleep(500);
    const liveNumber = await page.evaluate(() => {
        const producer = window.editor.getNodes().find((n) => n.source === '2');
        const node = window.editor.getNodes().find((n) => n.source === 'x * 2');
        return {
            producerType: producer?.getReturnType?.() ?? null,
            binding: node?.bindings?.x ?? null,
            returnType: node?.getReturnType?.() ?? null,
        };
    });
    check(
        'editing a connected producer retypes the consumer return (quantity -> number)',
        liveNumber.binding?.name === 'number' && liveNumber.returnType?.name === 'number',
        JSON.stringify(liveNumber),
    );
    await typeInto(producerNode, LATEX_5MM);
    await sleep(500);
    const liveQuantity = await page.evaluate(() => {
        const node = window.editor.getNodes().find((n) => n.source === 'x * 2');
        return { binding: node?.bindings?.x ?? null, returnType: node?.getReturnType?.() ?? null };
    });
    check(
        'editing the producer back restores the quantity return',
        liveQuantity.binding?.name === 'ValueWithUnits' && liveQuantity.returnType?.name === 'ValueWithUnits',
        JSON.stringify(liveQuantity),
    );

    // Disconnect through the editor API: the binding and the derived return
    // type must recompute back to untyped.
    const removed = await page.evaluate(async (source) => {
        const nodes = window.editor.getNodes();
        const consumerNode = nodes.find((n) => n.source === 'x * 2');
        const producerNode = nodes.find((n) => n.source === source);
        const conns = window.editor.getConnections().filter(
            (c) => c.source === producerNode?.id && c.target === consumerNode?.id,
        );
        for (const c of conns) await window.editor.removeConnection(c.id);
        return conns.length;
    }, SOURCE_5MM);
    await sleep(500);
    const cleared = await page.evaluate(() => {
        const nodes = window.editor.getNodes();
        const consumerNode = nodes.find((n) => n.source === 'x * 2');
        return {
            binding: consumerNode?.bindings?.x ?? null,
            returnType: consumerNode?.getReturnType?.()?.name ?? null,
        };
    });
    cleared.returnLabel = await consumer
        .locator('[data-testid="math-return-socket"] .socket')
        .getAttribute('title');
    check('disconnect removed the wire', removed > 0, `removed=${removed}`);
    check(
        'disconnecting clears the binding and recomputes the return type',
        cleared.binding == null && cleared.returnType === 'unknown' && cleared.returnLabel === 'return',
        JSON.stringify(cleared),
    );
    await shot('09-type-disconnected');

    // 7. Placeholder fragments (the structured editor's invalid draft): a
    //    mid-typing shape such as sqrt(x^<empty>) cannot be converted to
    //    our AST, so the node keeps the last convertible source, stays
    //    valid with no error region — even when Enter commits — and
    //    completing the fragment commits it.
    // Wire drags in sections 5-6 can pan the camera until the main node
    // leaves the viewport (its field then sits off-screen and edit focus
    // behaves badly); fit the view first, as a user would (Ctrl+0, the
    // fitView command's default binding).
    await page.keyboard.press('Control+0');
    await sleep(500);
    // NodeOrderKeeper owns DOM order (selection reorders it), so scope every
    // section-7 interaction to the main sqrt node by its editor id instead
    // of unscoped .first() matches, which can resolve to another math node.
    const mainMathId = await page.evaluate(
        (source) => window.editor.getNodes().find((n) => n.source === source)?.id ?? null,
        EXPRESSION_SOURCE,
    );
    if (mainMathId == null) throw new Error('main math node not found for section 7');
    const mainNode = page.locator(`[data-testid="math-expression-node"][data-node-id="${mainMathId}"]`);
    const renderedButton = mainNode.locator('[data-testid="math-field-rendered"]').first();
    for (let attempt = 0; attempt < 2; attempt += 1) {
        // dispatchEvent, not a coordinate click: by section 7 the producer
        // node from section 6 overlaps the main node's field button on
        // screen, so any point click lands on the producer (opening ITS
        // editor) and locator hit-target checks rightly refuse. The click
        // event itself is what beginEdit listens for.
        await renderedButton.dispatchEvent('click');
        await mainNode.locator('[data-testid="math-field-element"]').waitFor({ state: 'visible', timeout: 5000 });
        const focused = await page.waitForFunction(
            (nid) => document.activeElement?.getAttribute('data-testid') === 'math-field-element'
                && document.activeElement?.closest?.('[data-node-id]')?.getAttribute('data-node-id') === nid,
            mainMathId,
            { timeout: 2000 },
        ).then(() => true).catch(() => false);
        if (focused) break;
    }
    await sleep(250);

    // Baseline: the committed source before the placeholder fragment.
    let frag = await readField(mainMathId);
    check(
        'placeholder baseline: the widget is seeded from the committed sqrt source',
        frag?.nodeSource === EXPRESSION_SOURCE && /sqrt/.test(frag?.mfLatexValue ?? ''),
        JSON.stringify({ nodeSource: frag?.nodeSource, latexValue: (frag?.mfLatexValue ?? '').slice(0, 120) }),
    );

    await seedLatex(mainNode, LATEX_PLACEHOLDER_SQRT);
    frag = await readField(mainMathId);
    check(
        'placeholder fragment keeps the last convertible node source (mid-edit)',
        frag?.editing === true && frag?.nodeSource === EXPRESSION_SOURCE,
        JSON.stringify({ editing: frag?.editing, nodeSource: frag?.nodeSource }),
    );
    check(
        'placeholder fragment shows no error region and the node stays valid',
        frag?.errorText == null && frag?.fieldInvalid === false && frag?.nodeIsValid === true,
        JSON.stringify({ errorText: frag?.errorText, invalid: frag?.fieldInvalid, isValid: frag?.nodeIsValid }),
    );
    check(
        'placeholder fragment paints no source string anywhere',
        (frag?.paintedSourceAnywhere?.length ?? -1) === 0,
        JSON.stringify(frag?.paintedSourceAnywhere?.slice(0, 2)),
    );

    // Unconvertible fragments never reach the node source, even on Enter:
    // commit keeps the last-good source and re-typesets it.
    await page.keyboard.press('Enter');
    await sleep(400);
    frag = await readField(mainMathId);
    check(
        'Enter on a placeholder fragment keeps the last-good source (never commits the fragment)',
        frag?.editing === false && frag?.nodeSource === EXPRESSION_SOURCE && frag?.errorText == null,
        JSON.stringify({ editing: frag?.editing, nodeSource: frag?.nodeSource, errorText: frag?.errorText }),
    );
    check(
        'Enter on a placeholder fragment re-typesets the last-good formula',
        (frag?.katex ?? 0) > 0 && (frag?.sqrt ?? 0) > 0 && (frag?.frac ?? 0) > 0,
        JSON.stringify({ katex: frag?.katex, sqrt: frag?.sqrt, frac: frag?.frac }),
    );

    // Completing the fragment commits it.
    await openEditorFor(mainNode);
    await seedLatex(mainNode, LATEX_PLACEHOLDER_SQRT);
    frag = await readField(mainMathId);
    check(
        'reopened placeholder fragment again keeps the last-good source',
        frag?.nodeSource === EXPRESSION_SOURCE,
        JSON.stringify({ nodeSource: frag?.nodeSource }),
    );
    await seedLatex(mainNode, LATEX_SQRT_X2);
    frag = await readField(mainMathId);
    check(
        'completing the fragment commits the completed expression',
        frag?.editing === true && frag?.nodeSource === 'sqrt(x ^ 2)' && frag?.errorText == null,
        JSON.stringify({ editing: frag?.editing, nodeSource: frag?.nodeSource, errorText: frag?.errorText }),
    );
    await page.keyboard.press('Enter');
    await sleep(400);
    frag = await readField(mainMathId);
    check(
        'completed fragment typesets on commit (sqrt, no error surface)',
        frag?.editing === false && (frag?.sqrt ?? 0) > 0 && frag?.errorText == null && frag?.idleLabel?.includes('sqrt(x ^ 2)') === true,
        JSON.stringify({ editing: frag?.editing, sqrt: frag?.sqrt, errorText: frag?.errorText, idleLabel: frag?.idleLabel }),
    );

    // Restore the full expression so the final screenshots are representative.
    await typeInto(mainNode, LATEX_SQRT_DIV_PI);
    await sleep(300);
    await shot('06-final');

    // 8. Node chrome (feat-05): the collapse control sits on the LEFT of the
    //    title like every other node, the title is editable in place, and the
    //    help button opens the in-app documentation for the math node.
    const chromeId = await page.evaluate(
        () => window.editor.getNodes().find((n) => n.source === 'x * 2')?.id ?? null,
    );
    const chromeNode = page.locator(`[data-testid="math-expression-node"][data-node-id="${chromeId}"]`);
    const readChrome = () =>
        chromeNode.evaluate((el) => {
            const rectOf = (selector) => {
                const box = el.querySelector(selector)?.getBoundingClientRect();
                return box == null
                    ? null
                    : { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) };
            };
            const toggle = el.querySelector('[data-testid="math-toggle"]');
            const help = el.querySelector('[data-testid="math-help"]');
            const editor = el.querySelector('[data-testid="math-title-editor"]');
            const icon = help?.querySelector('use');
            return {
                toggle: rectOf('[data-testid="math-toggle"]'),
                title: rectOf('[data-testid="math-title"]'),
                help: rectOf('[data-testid="math-help"]'),
                titleText: el.querySelector('[data-testid="math-title"]')?.textContent?.trim() ?? null,
                ariaExpanded: toggle?.getAttribute('aria-expanded') ?? null,
                helpLabel: help?.getAttribute('aria-label') ?? null,
                helpIcon: icon?.getAttribute('href') ?? icon?.getAttribute('xlink:href') ?? null,
                editorVisible: editor != null && getComputedStyle(editor).display !== 'none',
                editorValue: editor instanceof HTMLInputElement ? editor.value : null,
                editorFocused: document.activeElement === editor,
            };
        });

    const chrome = await readChrome();
    check(
        'collapse control sits to the LEFT of the title (toggle.x < title.x)',
        chrome.toggle != null &&
            chrome.title != null &&
            chrome.toggle.w > 0 &&
            chrome.title.w > 0 &&
            chrome.toggle.x < chrome.title.x,
        `toggle.x=${chrome.toggle?.x} title.x=${chrome.title?.x} ${JSON.stringify(chrome.toggle)} ${JSON.stringify(chrome.title)}`,
    );
    check(
        'collapse control is the first control in the header',
        await chromeNode.evaluate((el) => {
            const first = el.querySelector('.math-header')?.firstElementChild;
            return first?.getAttribute('data-testid') === 'math-toggle';
        }),
        chrome.ariaExpanded ?? 'null',
    );
    check(
        'collapse control is expanded before the click and flips on click',
        chrome.ariaExpanded === 'true' &&
            (await (async () => {
                await chromeNode.locator('[data-testid="math-toggle"]').click();
                await sleep(450);
                const collapsedState = await readChrome();
                await chromeNode.locator('[data-testid="math-toggle"]').click();
                await sleep(450);
                const expandedAgain = await readChrome();
                return collapsedState.ariaExpanded === 'false' && expandedAgain.ariaExpanded === 'true';
            })()),
        JSON.stringify({ before: chrome.ariaExpanded }),
    );

    // (a) Editable title: a DOUBLE-click swaps in the shared inline editor;
    //     a SINGLE click must not (it used to steal focus from the canvas and
    //     break Ctrl+C/Ctrl+V — see fix-01). Enter commits the draft to the
    //     node, and the header keeps it through a re-render.
    //     SPEC CHANGE (fix-01): the old assertion "a click opens the editor"
    //     encoded the regression and is replaced by this stronger pair.
    await chromeNode.locator('[data-testid="math-title"]').click();
    await sleep(300);
    const singleClick = await readChrome();
    const activeAfterSingle = await page.evaluate(() => {
        const el = document.activeElement;
        return el ? `${el.tagName}${el.className ? '.' + el.className : ''}` : null;
    });
    check(
        'a single click on the title does NOT open the inline title editor',
        singleClick.editorVisible === false && singleClick.editorFocused === false,
        JSON.stringify({ visible: singleClick.editorVisible, focused: singleClick.editorFocused, activeElement: activeAfterSingle }),
    );
    // ...and canvas copy/paste still works right after that click.
    const pasteBefore = await page.evaluate(() => window.editor.getNodes().length);
    await page.keyboard.press('Control+c');
    await sleep(250);
    await page.keyboard.press('Control+v');
    await sleep(1400);
    const pasteAfterState = await page.evaluate((oldCount) => {
        const nodes = window.editor.getNodes();
        const clones = nodes.filter((n) => n.type === 'math-expression' && n.source === 'x * 2');
        return { total: nodes.length, mathClones: clones.map((n) => n.id) };
    }, pasteBefore);
    check(
        'Ctrl+C/Ctrl+V pastes the selected math node after a single title click',
        pasteAfterState.total === pasteBefore + 1,
        JSON.stringify({ before: pasteBefore, after: pasteAfterState.total }),
    );
    // Remove the pasted clone so later checks see the original node only.
    await page.evaluate(async (chromeIdArg) => {
        const clones = window.editor.getNodes().filter((n) => n.type === 'math-expression' && n.source === 'x * 2' && n.id !== chromeIdArg);
        for (const c of clones) {
            for (const conn of window.editor.getConnections()) {
                if (conn.source === c.id || conn.target === c.id) await window.editor.removeConnection(conn.id);
            }
            await window.editor.removeNode(c.id);
        }
    }, chromeId);
    await sleep(300);
    await chromeNode.locator('[data-testid="math-title"]').dblclick();
    await chromeNode.locator('[data-testid="math-title-editor"]').waitFor({ state: 'visible', timeout: 3000 });
    await sleep(150);
    const editing = await readChrome();
    check(
        'double-clicking the title opens the inline title editor with the current title',
        editing.editorVisible === true &&
            editing.editorValue === 'Math expression' &&
            editing.editorFocused === true,
        JSON.stringify({ visible: editing.editorVisible, value: editing.editorValue, focused: editing.editorFocused }),
    );
    await chromeNode.locator('[data-testid="math-title-editor"]').fill('Perimeter');
    await page.keyboard.press('Enter');
    await sleep(350);
    const commitState = await page.evaluate(() => {
        const node = window.editor.getNodes().find((n) => n.source === 'x * 2');
        return { title: node?.getTitle?.() ?? null, explicit: node?.getExplicitTitle?.() ?? null };
    });
    const committed = await readChrome();
    check(
        'Enter commits the renamed title to the node',
        commitState.title === 'Perimeter' && commitState.explicit === 'Perimeter',
        JSON.stringify(commitState),
    );
    check(
        'header shows the renamed title',
        committed.titleText === 'Perimeter' && committed.editorVisible === false,
        JSON.stringify({ titleText: committed.titleText, editorVisible: committed.editorVisible }),
    );

    // A canvas re-render (collapse/expand) must not lose the rename — and it
    // must beat the derived collapsed title, which would show the typeset.
    await chromeNode.locator('[data-testid="math-toggle"]').click();
    await sleep(450);
    const renamedCollapsed = await readChrome();
    await chromeNode.locator('[data-testid="math-toggle"]').click();
    await sleep(450);
    const renamedExpanded = await readChrome();
    check(
        'renamed title survives a collapse/expand re-render (wins while collapsed)',
        renamedCollapsed.titleText === 'Perimeter' && renamedExpanded.titleText === 'Perimeter',
        JSON.stringify({ collapsed: renamedCollapsed.titleText, expanded: renamedExpanded.titleText }),
    );

    // Escape discards the draft: the previous title stays.
    await chromeNode.locator('[data-testid="math-title"]').dblclick();
    await chromeNode.locator('[data-testid="math-title-editor"]').waitFor({ state: 'visible', timeout: 3000 });
    await chromeNode.locator('[data-testid="math-title-editor"]').fill('Discarded');
    await page.keyboard.press('Escape');
    await sleep(350);
    const cancelled = await readChrome();
    const cancelledNode = await page.evaluate(
        () => window.editor.getNodes().find((n) => n.source === 'x * 2')?.getTitle?.() ?? null,
    );
    check(
        'Escape cancels the rename and keeps the previous title',
        cancelledNode === 'Perimeter' && cancelled.titleText === 'Perimeter' && cancelled.editorVisible === false,
        JSON.stringify({ node: cancelledNode, titleText: cancelled.titleText }),
    );

    // An unrenamed node keeps its derived title (the rename is opt-in).
    const untouched = await page.evaluate(
        (source) => {
            const node = window.editor.getNodes().find((n) => n.source === source);
            return {
                title: node?.getTitle?.() ?? null,
                explicit: typeof node?.getExplicitTitle === 'function' ? node.getExplicitTitle() : 'no accessor',
            };
        },
        EXPRESSION_SOURCE,
    );
    check(
        'an unrenamed math node still derives "Math expression"',
        untouched.title === 'Math expression' && untouched.explicit === null,
        JSON.stringify(untouched),
    );

    // (c) Help: a labelled button that opens the node's documentation topic.
    check(
        'help button is present, labelled, and carries the help glyph',
        committed.help != null &&
            committed.help.w > 0 &&
            typeof committed.helpLabel === 'string' &&
            /^Open documentation for .+/.test(committed.helpLabel) &&
            committed.helpLabel.includes('Perimeter') &&
            committed.helpIcon === '#svg-icon-help-button',
        JSON.stringify({ label: committed.helpLabel, icon: committed.helpIcon, rect: committed.help }),
    );
    await chromeNode.locator('[data-testid="math-help"]').click();
    let docs = { visible: false, title: null, summary: null };
    try {
        await page.locator('.docs-panel').waitFor({ state: 'visible', timeout: 4000 });
        await sleep(250);
        docs = await page.evaluate(() => ({
            visible: true,
            title: document.querySelector('.docs-panel .docs-article-title')?.textContent?.trim() ?? null,
            summary: document.querySelector('.docs-panel .docs-summary')?.textContent?.trim() ?? null,
        }));
    } catch {
        /* asserted below */
    }
    check(
        'clicking help opens the documentation panel on the Math expression topic',
        docs.visible === true && docs.title === 'Math expression' && /Evaluates a free-form/.test(docs.summary ?? ''),
        JSON.stringify(docs),
    );
    await shot('10-math-help-docs');
    if (docs.visible) {
        await page.locator('.docs-panel .docs-close').click();
        await sleep(350);
    }

    check('no console errors or page errors', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '));

    writeFileSync(
        `${OUT}results.json`,
        JSON.stringify({ url: URL, expression: EXPRESSION_SOURCE, checks, failures, consoleErrors, final: state }, null, 2),
    );
    console.log(JSON.stringify({ checks: checks.length, failed: failures, consoleErrors }, null, 2));
} catch (error) {
    failures.push(`harness error: ${error.message}`);
    console.error('MATH-FIELD ERROR:', error.stack ?? error.message);
    try {
        await shot('99-error');
    } catch {
        /* page may be closed */
    }
    console.log(JSON.stringify({ checks: checks.length, failed: failures, consoleErrors }, null, 2));
} finally {
    await browser.close().catch(() => {});
    server.stop();
}

if (failures.length > 0) {
    console.error(`MATH-FIELD FAIL: ${failures.join(' | ')}`);
    process.exitCode = 1;
} else {
    console.log('MATH-FIELD PASS');
}
