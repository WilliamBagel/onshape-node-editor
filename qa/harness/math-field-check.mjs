#!/usr/bin/env node
// Math expression field check (permanent harness, qa:math-field).
//
// The math node's field is one representation (Desmos-style): the box is
// always the typeset formula — idle, and re-typeset live on every keystroke
// while editing. The editable element is a text-transparent textarea overlaid
// on the typeset output, so the raw source characters are never painted (only
// its caret/selection are). This harness drives the real app end to end:
//
//   1. open the real Add-node palette (Shift+A), search "math", insert
//      "Math expression" — no test hooks, no direct node creation;
//   2. click the field, type `sqrt(x^2 + y^2) / PI`, press Enter, and assert
//      the field itself renders a KaTeX sqrt and fraction;
//   3. assert there is no separate `.math-preview` block below the field;
//   4. click the field and type a NEW expression WITHOUT committing: assert
//      the typeset output already follows the draft (KaTeX sqrt/fraction and
//      MathML msqrt/mfrac), that the textarea's colour/fill are transparent
//      and that no visible element anywhere on the page paints the source
//      string, that the caret is visible and the textarea is focused;
//   5. press Enter and assert the formula is typeset again in the same field
//      with no editable layer and no painted source;
//   6. assert an invalid draft keeps the last typeset (never the text) and a
//      committed-invalid field is an error surface with no text fallback. The
//      "keeps the last typeset" half is measured, not assumed: the PAINTED
//      text of the live layer (every visible leaf concatenated; KaTeX splits a
//      token across spans) must be unchanged by an incomplete draft and must
//      never contain the letters being typed (`sqr` on the way to `sqrt(`);
//   7. fail on any console error / page error.
//
// Dev server: port 5232 (strictPort), started if nothing is listening and
// stopped on exit. Report + screenshots: tmp/qa-runs/math-field/.
//
// Usage: pnpm qa:math-field
//        QA_URL=http://127.0.0.1:5232/onshape-node-editor/ pnpm qa:math-field
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { ownOutputDir } from './own-output.mjs';
import { assertOwnServer } from './lib/dev-server.mjs';

const URL = process.env.QA_URL ?? 'http://127.0.0.1:5232/onshape-node-editor/';
const PORT = '5232';
// A supplied URL must serve THIS worktree (see qa/harness/lib/dev-server.mjs).
await assertOwnServer(URL, { label: 'math-field', port: 5232, explicit: process.env.QA_URL != null });

const OUT = 'tmp/qa-runs/math-field/';
const EXPRESSION = 'sqrt(x^2 + y^2) / PI';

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

async function reachable() {
    try {
        const res = await fetch(URL, { method: 'GET' });
        return res.ok;
    } catch {
        return false;
    }
}

let server = null;
const shutdown = () => {
    if (server && server.exitCode == null && server.signalCode == null) {
        server.kill('SIGTERM');
        server = null;
    }
};
process.on('exit', shutdown);
process.on('SIGINT', () => { shutdown(); process.exit(130); });
process.on('SIGTERM', () => { shutdown(); process.exit(143); });

if (process.env.QA_URL != null) {
    // An explicit server (e.g. one started by hand for debugging) is used
    // as-is, but it must be reachable.
    if (!(await reachable())) {
        console.error(`FAIL  QA_URL is not reachable: ${URL}`);
        process.exit(1);
    }
} else {
    // Own port 5232: a server left by another worktree would serve a
    // different build, so reclaim the port before starting ours.
    try {
        execFileSync('fuser', ['-k', `${PORT}/tcp`], { stdio: 'ignore' });
    } catch {
        // Nothing listening (or fuser unavailable): the spawn below reports
        // a real failure.
    }
    for (let i = 0; i < 20 && (await reachable()); i += 1) await sleep(250);

    console.log(`starting dev server on port ${PORT}…`);
    server = spawn('pnpm', ['exec', 'vite', '--port', PORT, '--host', '127.0.0.1', '--strictPort'], {
        cwd: process.cwd(),
        stdio: 'ignore',
    });
    server.on('error', (err) => console.error('dev server failed:', err.message));
    let up = false;
    for (let i = 0; i < 80 && !up; i += 1) {
        await sleep(500);
        up = await reachable();
    }
    if (!up) {
        console.error(`FAIL  dev server did not become reachable at ${URL}`);
        shutdown();
        process.exit(1);
    }
}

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
 * Painted-text measurement for one region of the live page.
 *
 * Looking for the whole source string inside ONE leaf's textContent is not a
 * measurement: KaTeX splits a token across several spans, so no leaf ever
 * equals it and the check passes while the characters are plainly on screen.
 * Concatenate instead: every TEXT node under the root whose parent actually
 * paints — non-zero box, visible, opaque colour, not inside the transparent
 * textarea — skipping the `.katex-mathml` subtree, KaTeX's clipped MathML copy
 * of the same formula (it is not painted; counting it would make any token
 * look "painted", and counting nothing would hide a real regression).
 */
await page.addInitScript(() => {
    window.__qaPaintedTextOf = (root) => {
        if (root == null) return null;
        const parse = (value) => {
            const m = /rgba?\(([^)]+)\)/.exec(value ?? '');
            if (!m) return null;
            const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
            return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
        };
        const paints = (el) => {
            if (el == null) return false;
            if (el.closest('textarea') != null) return false;
            for (let cur = el; cur != null; cur = cur.parentElement) {
                const cs = getComputedStyle(cur);
                if (cs.display === 'none') return false;
                if (cs.visibility === 'hidden') return false;
                if (Number(cs.opacity) <= 0.05) return false;
            }
            const cs = getComputedStyle(el);
            const color = parse(cs.color);
            const fill = parse(cs.webkitTextFillColor ?? cs.color);
            if (color == null || color.a <= 0.05) return false;
            if (fill != null && fill.a <= 0.05) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };
        const parts = [];
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            const el = node.parentElement;
            if (el == null) continue;
            if (el.closest('.katex-mathml') != null) continue;
            if (!paints(el)) continue;
            parts.push(node.nodeValue ?? '');
        }
        return parts.join('');
    };
});

/**
 * Read the math field's state and computed colours from the live page.
 *
 * The source-visibility checks need more than colours: they need proof that
 * no visible element paints the raw source characters. `paintedSource` is a
 * DOM walk over every text node in the field (and, as a safety net, the whole
 * document), keeping only nodes whose characters include the current source,
 * that are actually paintable (non-zero box, not display:none/visibility:
 * hidden/opacity 0, not clipped by KaTeX's MathML a11y layer) and whose
 * computed colour has alpha. The only allowed carrier is the transparent
 * <textarea> itself.
 */
const readField = (nodeId = null) =>
    page.evaluate((nid) => {
        const parse = (value) => {
            const m = /rgba?\(([^)]+)\)/.exec(value ?? '');
            if (!m) return null;
            const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
            return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
        };
        const background = (el) => {
            for (let cur = el; cur != null; cur = cur.parentElement) {
                const parsed = parse(getComputedStyle(cur).backgroundColor);
                if (parsed != null && parsed.a > 0.5) return parsed;
            }
            return parse(getComputedStyle(document.body).backgroundColor);
        };
        const rectOf = (el) => {
            if (el == null) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
        };
        /** Is this element's text painted (visible and not clipped away)? */
        const paints = (el) => {
            if (el == null) return false;
            if (el.closest('textarea') != null) return false;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            if (Number(cs.opacity) <= 0.05) return false;
            for (let cur = el; cur != null; cur = cur.parentElement) {
                const style = getComputedStyle(cur);
                // KaTeX's <span class="katex-mathml"> a11y layer is clipped to
                // a 1px box; its characters are not painted anywhere.
                if (style.clipPath != null && style.clipPath !== 'none') return false;
                if (style.clip != null && style.clip !== 'auto' && style.clip !== '') return false;
                if (style.overflow === 'hidden' && cur.clientWidth <= 1 && cur.clientHeight <= 1) return false;
            }
            const color = parse(cs.color);
            const fill = parse(cs.webkitTextFillColor ?? cs.color);
            if (color == null || color.a <= 0.05) return false;
            if (fill != null && fill.a <= 0.05) return false;
            // A text node's parent can still be an empty inline wrapper; require
            // a real box so a 0×0 span cannot fake "visible".
            const r = el.getBoundingClientRect();
            return r.width > 1 && r.height > 1;
        };
        const scan = (root, needle, exclude) => {
            const hits = [];
            if (needle === '') return hits;
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const node = walker.currentNode;
                const el = node.parentElement;
                if (el == null || el === exclude || el.closest('textarea') != null) continue;
                if (!(node.nodeValue ?? '').includes(needle)) continue;
                if (!paints(el)) continue;
                hits.push({
                    tag: el.tagName.toLowerCase(),
                    cls: el.className?.toString?.() ?? '',
                    text: (node.nodeValue ?? '').trim().slice(0, 60),
                    color: getComputedStyle(el).color,
                    rect: rectOf(el),
                });
            }
            return hits;
        };

        // NodeOrderKeeper reorders DOM on selection, so an unscoped first
        // match is not a stable node identity. Callers that know the node
        // id pass it (section 8 onward) and read scoped to that node.
        const node = nid != null
            ? document.querySelector(`[data-testid="math-expression-node"][data-node-id="${nid}"]`)
            : document.querySelector('[data-testid="math-expression-node"]');
        const field = node?.querySelector('[data-testid="math-field"]');
        if (field == null || node == null) return null;
        const source = field.querySelector('[data-testid="math-field-source"]');
        const highlight = field.querySelector('[data-testid="math-field-highlight"]');
        const idle = field.querySelector('[data-testid="math-field-rendered"]');
        const live = field.querySelector('[data-testid="math-field-live"]');
        const sourceStyle = source ? getComputedStyle(source) : null;
        const raw = (source?.value ?? '').trim();
        const bg = background(field);

        return {
            hasField: true,
            previews: document.querySelectorAll('.math-preview').length,
            // Idle field (committed formula).
            katex: field.querySelectorAll('.katex').length,
            sqrt: field.querySelectorAll('.katex .sqrt').length,
            frac: field.querySelectorAll('.katex .mfrac').length,
            // Editing field (live typeset of the draft).
            editing: source != null,
            liveKatex: live?.querySelectorAll('.katex').length ?? 0,
            liveSqrt: live?.querySelectorAll('.katex .sqrt').length ?? 0,
            liveFrac: live?.querySelectorAll('.katex .mfrac').length ?? 0,
            liveMathmlSqrt: live?.querySelectorAll('.katex-mathml msqrt, .katex-mathml .msqrt').length ?? 0,
            liveMathmlFrac: live?.querySelectorAll('.katex-mathml mfrac, .katex-mathml .mfrac').length ?? 0,
            liveTex: live?.querySelector('.katex-mathml annotation[encoding="application/x-tex"]')?.textContent ?? null,
            livePlaceholder: live?.querySelector('.math-placeholder')?.textContent ?? null,
            liveText: live?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? null,
            // The characters the live layer actually PAINTS: every visible
            // leaf concatenated, MathML copy skipped (see __qaPaintedTextOf).
            livePaintedText: live == null ? null : (window.__qaPaintedTextOf?.(live) ?? null),
            // The old painted-source design must be gone entirely.
            highlightPresent: highlight != null || field.querySelector('.math-highlight') != null,
            // Unpainted source: colour AND the WebKit fill are transparent.
            sourceValue: source?.value ?? null,
            sourceLabel: source?.getAttribute('aria-label') ?? null,
            sourceColor: sourceStyle?.color ?? null,
            sourceFill: sourceStyle?.webkitTextFillColor ?? null,
            sourceOpacity: sourceStyle?.opacity ?? null,
            caretColor: sourceStyle?.caretColor ?? null,
            sourceSelectionStart: source?.selectionStart ?? null,
            sourceSelectionEnd: source?.selectionEnd ?? null,
            selectedText: (() => {
                if (source == null || source.selectionStart == null) return null;
                return source.value.slice(source.selectionStart, source.selectionEnd);
            })(),
            // Any visible element painting the raw source characters.
            paintedSource: scan(field, raw, source),
            paintedSourceAnywhere: scan(document.body, raw, source),
            background: bg,
            fieldRect: rectOf(field),
            liveRect: rectOf(live),
            sourceRect: rectOf(source),
            idleLabel: idle?.getAttribute('aria-label') ?? null,
            focusedTestId: document.activeElement?.getAttribute?.('data-testid') ?? null,
            nodeWidth: node.getBoundingClientRect().width,
            nodeRight: node.getBoundingClientRect().right,
            fieldRight: field.getBoundingClientRect().right,
            fieldWidth: field.getBoundingClientRect().width,
        };
    }, nodeId);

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

    // 2. Click the field, type the expression, commit with Enter.
    await page.locator('[data-testid="math-field-rendered"]').first().click();
    const source = page.locator('[data-testid="math-field-source"]').first();
    await source.waitFor({ state: 'visible', timeout: 5000 });
    await source.fill(EXPRESSION);
    await page.keyboard.press('Enter');
    await sleep(400);

    let state = await readField();
    check('rendered field shows a KaTeX formula after Enter', state != null && state.katex > 0, JSON.stringify({ katex: state?.katex }));
    check('rendered field contains a KaTeX square root', state != null && state.sqrt > 0, `sqrt=${state?.sqrt}`);
    check('rendered field contains a KaTeX fraction', state != null && state.frac > 0, `frac=${state?.frac}`);
    check('no separate .math-preview block below the field', state != null && state.previews === 0, `found=${state?.previews}`);
    check('editing ended and the field is typeset again', state != null && !state.editing, JSON.stringify({ editing: state?.editing }));
    check('idle field is labelled with the source', state?.idleLabel?.includes(EXPRESSION) === true, state?.idleLabel ?? '');
    check('focus returned to the rendered field after Enter', state?.focusedTestId === 'math-field-rendered', state?.focusedTestId ?? '');
    const widthAfterRender = state?.nodeWidth ?? 0;
    check(
        'node card has a non-zero width and contains the field',
        (state?.nodeWidth ?? 0) > 150 && (state?.fieldWidth ?? 0) > 0 && (state?.fieldRight ?? 0) <= (state?.nodeRight ?? -1) + 1,
        JSON.stringify({ node: state?.nodeWidth, field: state?.fieldWidth, fieldRight: state?.fieldRight, nodeRight: state?.nodeRight }),
    );
    await shot('03-rendered');

    // 3. Desmos-style editing: the field typesets the DRAFT live, before any
    //    commit, and never paints the source characters.
    await page.locator('[data-testid="math-field-rendered"]').first().click();
    await page.locator('[data-testid="math-field-source"]').first().waitFor({ state: 'visible', timeout: 5000 });
    await sleep(200);

    state = await readField();
    check(
        'click keeps the field on the typeset formula (no source swap)',
        state != null && state.editing && (state.liveKatex ?? 0) > 0 && (state.liveSqrt ?? 0) > 0,
        JSON.stringify({ editing: state?.editing, liveKatex: state?.liveKatex, liveSqrt: state?.liveSqrt }),
    );
    check('textarea holds the committed expression', state?.sourceValue === EXPRESSION, state?.sourceValue ?? 'null');
    check(
        'the old painted-source layer is gone (no <pre>/highlight element)',
        state?.highlightPresent === false,
        `highlightPresent=${state?.highlightPresent}`,
    );

    // Clear the draft: the live layer must stop showing the committed formula,
    // so what follows can only be the new draft being typeset.
    await source.fill('');
    await sleep(150);
    state = await readField();
    check(
        'cleared draft shows the placeholder, not a stale formula',
        (state?.liveKatex ?? -1) === 0 && state?.livePlaceholder === 'Enter an expression',
        JSON.stringify({ liveKatex: state?.liveKatex, placeholder: state?.livePlaceholder }),
    );

    // Type a partial, still-invalid draft: one complete fraction, no sqrt yet.
    await page.keyboard.type('x / y');
    await sleep(200);
    state = await readField();
    check(
        'live render before Enter: the drafted fraction is already typeset',
        (state?.liveFrac ?? 0) >= 1 && (state?.liveSqrt ?? 0) === 0 && (state?.editing ?? false),
        JSON.stringify({ liveFrac: state?.liveFrac, liveSqrt: state?.liveSqrt, editing: state?.editing }),
    );

    // Replace it with the target expression, typed key by key, and check the
    // typeset output THROUGH THE WHOLE EDIT — nothing is committed yet.
    await page.keyboard.press('Control+A');
    await page.keyboard.type(EXPRESSION);
    await sleep(250);
    const liveState = await readField();
    check(
        'live render before Enter: field typesets sqrt + fraction of the draft',
        (liveState?.liveSqrt ?? 0) > 0 && (liveState?.liveFrac ?? 0) > 0 && (liveState?.liveKatex ?? 0) > 0,
        JSON.stringify({ liveSqrt: liveState?.liveSqrt, liveFrac: liveState?.liveFrac, liveKatex: liveState?.liveKatex }),
    );
    check(
        'live render before Enter: KaTeX MathML follows the draft (msqrt/mfrac)',
        (liveState?.liveMathmlSqrt ?? 0) > 0 && (liveState?.liveMathmlFrac ?? 0) > 0 && /sqrt/.test(liveState?.liveTex ?? ''),
        JSON.stringify({ msqrt: liveState?.liveMathmlSqrt, mfrac: liveState?.liveMathmlFrac, tex: liveState?.liveTex }),
    );
    check(
        'live render before Enter: the commit has not happened (still editing)',
        liveState?.editing === true && liveState?.sourceValue === EXPRESSION,
        JSON.stringify({ editing: liveState?.editing, source: liveState?.sourceValue }),
    );

    // (b) No painted source text: the textarea's glyphs are unpainted, and no
    //     visible element in the field (or the document) carries the source.
    check(
        'textarea text is unpainted (color and -webkit-text-fill-color transparent)',
        /rgba?\([^)]*,\s*0\)|transparent/.test(liveState?.sourceColor ?? '') &&
            /rgba?\([^)]*,\s*0\)|transparent/.test(liveState?.sourceFill ?? ''),
        `color=${liveState?.sourceColor} fill=${liveState?.sourceFill} opacity=${liveState?.sourceOpacity}`,
    );
    check(
        'the source string is painted by no visible element in the field',
        (liveState?.paintedSource?.length ?? -1) === 0,
        JSON.stringify(liveState?.paintedSource),
    );
    check(
        'the source string is painted by no visible element anywhere on the page',
        (liveState?.paintedSourceAnywhere?.length ?? -1) === 0,
        JSON.stringify(liveState?.paintedSourceAnywhere?.slice(0, 3)),
    );

    // (c) The real editable element keeps working: focused, caret visible.
    check(
        'caret is visible while editing (caret-color not transparent)',
        liveState?.caretColor != null &&
            liveState.caretColor !== 'rgba(0, 0, 0, 0)' &&
            liveState.caretColor !== 'transparent',
        liveState?.caretColor ?? 'null',
    );
    check(
        'the textarea is focused and its caret is at the typed end',
        liveState?.focusedTestId === 'math-field-source' &&
            liveState?.sourceSelectionStart === EXPRESSION.length &&
            liveState?.sourceSelectionEnd === EXPRESSION.length,
        JSON.stringify({ focus: liveState?.focusedTestId, start: liveState?.sourceSelectionStart, end: liveState?.sourceSelectionEnd }),
    );
    check(
        'the editable layer overlays the typeset output inside the field',
        liveState?.sourceRect != null &&
            liveState?.liveRect != null &&
            liveState?.fieldRect != null &&
            // The transparent input covers the typeset box on every side, so
            // clicks/selection land on the glyphs the user is looking at.
            liveState.sourceRect.left <= liveState.liveRect.left + 2 &&
            liveState.sourceRect.right >= liveState.liveRect.right - 2 &&
            liveState.sourceRect.top <= liveState.liveRect.top + 2 &&
            liveState.sourceRect.bottom >= liveState.liveRect.bottom - 2 &&
            // And the overlay stays inside the field box (not off-screen).
            liveState.sourceRect.left >= liveState.fieldRect.left - 1 &&
            liveState.sourceRect.right <= liveState.fieldRect.right + 1,
        JSON.stringify({ source: liveState?.sourceRect, live: liveState?.liveRect, field: liveState?.fieldRect }),
    );
    check('textarea keeps its accessibility label', liveState?.sourceLabel?.includes('Math expression source') === true, liveState?.sourceLabel ?? '');
    check('editing does not resize the node card', Math.abs((liveState?.nodeWidth ?? 0) - widthAfterRender) <= 1, JSON.stringify({ before: widthAfterRender, editing: liveState?.nodeWidth }));
    await shot('04-editing-live');

    // 4. Enter commits; the field is typeset with no editable layer left.
    await page.keyboard.press('Enter');
    await sleep(400);
    state = await readField();
    check('Enter commits and re-typesets the formula in the same field', state != null && state.katex > 0 && !state.editing, JSON.stringify({ katex: state?.katex, editing: state?.editing }));
    check('fraction and sqrt survive the edit round-trip', (state?.frac ?? 0) > 0 && (state?.sqrt ?? 0) > 0, JSON.stringify({ frac: state?.frac, sqrt: state?.sqrt }));
    check('commit leaves no editable layer and no painted source', state?.highlightPresent === false && (state?.paintedSourceAnywhere?.length ?? -1) === 0, JSON.stringify(state?.paintedSourceAnywhere?.slice(0, 3)));
    check('focus returned to the rendered field after Enter', state?.focusedTestId === 'math-field-rendered', state?.focusedTestId ?? '');
    check('still no separate .math-preview block', state != null && state.previews === 0, `found=${state?.previews}`);
    check('render round-trip leaves the node size unchanged', Math.abs((state?.nodeWidth ?? 0) - widthAfterRender) <= 1, JSON.stringify({ before: widthAfterRender, after: state?.nodeWidth }));
    await shot('05-rendered-again');

    // 6. Wave-2 node chrome: the return port is at the node's top-right (the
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

    // 7. Type propagation through a real wire: quantity producer `5 mm` into
    //    `x * 2` must turn the return socket type from 'return' (unknown) into
    //    ValueWithUnits. Nodes are added through the real palette.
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
    const typeInto = async (locator, text) => {
        await locator.locator('[data-testid="math-field-rendered"]').click();
        const src = locator.locator('[data-testid="math-field-source"]');
        await src.waitFor({ state: 'visible', timeout: 5000 });
        await src.fill(text);
        await page.keyboard.press('Enter');
        await sleep(350);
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
    await typeInto(producerBlank, '5 mm');
    const producer = bySource('5 mm');
    await producer.waitFor({ state: 'visible', timeout: 5000 });

    await addMathAt(320, 660);
    const consumerBlank = blankMathNode();
    await consumerBlank.waitFor({ state: 'visible', timeout: 5000 });
    await typeInto(consumerBlank, 'x * 2');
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

    const propagated = await page.evaluate(() => {
        const nodes = window.editor?.getNodes?.() ?? [];
        const consumerNode = nodes.find((n) => n.source === 'x * 2');
        const producerNode = nodes.find((n) => n.source === '5 mm');
        return {
            connections: window.editor?.getConnections?.().length ?? null,
            producerType: producerNode?.getReturnType?.() ?? producerNode?.outputs?.return?.socket?.valueType ?? null,
            binding: consumerNode?.bindings?.x ?? null,
            returnType: consumerNode?.getReturnType?.() ?? consumerNode?.outputs?.return?.socket?.valueType ?? null,
        };
    });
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
    const producerId = await page.evaluate(() => window.editor.getNodes().find((n) => n.source === '5 mm')?.id ?? null);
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
    await typeInto(producerNode, '5 mm');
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
    const removed = await page.evaluate(async () => {
        const nodes = window.editor.getNodes();
        const consumerNode = nodes.find((n) => n.source === 'x * 2');
        const producerNode = nodes.find((n) => n.source === '5 mm');
        const conns = window.editor.getConnections().filter(
            (c) => c.source === producerNode?.id && c.target === consumerNode?.id,
        );
        for (const c of conns) await window.editor.removeConnection(c.id);
        return conns.length;
    });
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

    // 8. Invalid drafts keep the error surface and never show the source:
    //    mid-edit the LAST VALID typeset stays up — measured as painted text —
    //    and once committed the field is an error surface with no text
    // fallback.
    // force:true — locator's strict hit-target check rejects this spot
    // because the button's own KaTeX child spans sit at the click point;
    // force still delivers the same click event to the button (beginEdit),
    // which is what a real user's bubbled click does. A raw mouse click at
    // the center instead trips the field's tap handling and drops edit mode.
    // After the preceding wire-disconnect drag the first click can also lose
    // focus before the textarea takes it (blur commits instantly), so retry
    // once until the source textarea actually holds focus — the click a
    // user would simply repeat.
    // Wire drags in sections 5-7 can pan the camera until the main node
    // leaves the viewport (its field then sits off-screen and edit focus
    // behaves badly); fit the view first, as a user would (Ctrl+0, the
    // fitView command's default binding).
    await page.keyboard.press('Control+0');
    await sleep(500);
    // NodeOrderKeeper owns DOM order (selection reorders it), so scope every
    // section-8 interaction to the main sqrt node by its editor id instead
    // of unscoped .first() matches, which can resolve to another math node.
    const mainMathId = await page.evaluate(
        () => window.editor.getNodes().find((n) => n.source === 'sqrt(x^2 + y^2) / PI')?.id ?? null,
    );
    if (mainMathId == null) throw new Error('main math node not found for section 8');
    const renderedButton = page.locator(`[data-testid="math-expression-node"][data-node-id="${mainMathId}"] [data-testid="math-field-rendered"]`).first();
    const sourceField = page.locator(`[data-testid="math-expression-node"][data-node-id="${mainMathId}"] [data-testid="math-field-source"]`).first();
    for (let attempt = 0; attempt < 2; attempt += 1) {
        // dispatchEvent, not a coordinate click: by section 8 the producer
        // node from section 7 overlaps the main node's field button on
        // screen, so any point click lands on the producer (opening ITS
        // editor) and locator hit-target checks rightly refuse. The click
        // event itself is what beginEdit listens for.
        await renderedButton.dispatchEvent('click');
        await sourceField.waitFor({ state: 'visible', timeout: 5000 });
        const focused = await page.waitForFunction(
            (nid) => document.activeElement?.getAttribute('data-testid') === 'math-field-source'
                && document.activeElement?.closest?.('[data-node-id]')?.getAttribute('data-node-id') === nid,
            mainMathId,
            { timeout: 2000 },
        ).then(() => true).catch(() => false);
        if (focused) break;
    }
    await page.locator('[data-testid="math-field-source"]').first().waitFor({ state: 'visible', timeout: 5000 });
    await sleep(250);

    // Baseline: the painted text of a complete expression. Every later
    // incomplete draft must leave this string untouched.
    const validEdit = await readField(mainMathId);
    const paintedValid = validEdit?.livePaintedText ?? null;
    check(
        'valid draft: the live layer paints a typeset formula, never the source',
        validEdit?.sourceValue === EXPRESSION &&
            typeof paintedValid === 'string' &&
            paintedValid.length > 0 &&
            !/sqr|sqrt/.test(paintedValid),
        `painted=${JSON.stringify(paintedValid)}`,
    );

    // Incomplete drafts, typed KEY BY KEY like a user: `fill()` would jump
    // straight to the final invalid string and never produce the intermediate
    // states that exposed the defect. Cases: a half-typed function name (`sqr`
    // parses as an identifier, so it used to be typeset as glyphs), an
    // unclosed group, and a dangling operator (`x + ` used to fall back to the
    // typeset of the single letter `x`).
    const incompleteDrafts = [
        { typed: 'sqrt(', forbidden: ['sqr', 'sqrt'] },
        { typed: 'sqrt(x^', forbidden: ['sqr', 'sqrt'] },
        // `x` alone is legitimately painted (`πx2+y2` contains it), so the
        // guard for this draft is the unchanged-text assertion; the token test
        // only rejects the draft itself leaking (`x +` → `x+` glyphs).
        { typed: 'x + ', forbidden: ['x+'] },
    ];
    const typeDraft = async (text) => {
        // Focus, don't point-click: the live typeset layer overlays the
        // textarea, so a coordinate click on the source is hit-target
        // rejected. Focus is what typing needs.
        await page.locator(`[data-testid="math-expression-node"][data-node-id="${mainMathId}"] [data-testid="math-field-source"]`).first().focus();
        await page.keyboard.press('Control+A');
        await page.keyboard.type(text, { delay: 25 });
        await sleep(300);
    };
    let midInvalid = null;
    for (const draft of incompleteDrafts) {
        await typeDraft(draft.typed);
        const mid = await readField(mainMathId);
        const painted = mid?.livePaintedText ?? null;
        const leaks = draft.forbidden.filter((token) => (painted ?? '').includes(token));
        check(
            `incomplete draft ${JSON.stringify(draft.typed)}: painted text is unchanged (last typeset kept)`,
            mid?.sourceValue === draft.typed && painted != null && painted === paintedValid,
            `painted=${JSON.stringify(painted)} valid=${JSON.stringify(paintedValid)}`,
        );
        check(
            `incomplete draft ${JSON.stringify(draft.typed)}: painted text never contains the typed token`,
            typeof painted === 'string' && leaks.length === 0,
            `painted=${JSON.stringify(painted)} leaked=${JSON.stringify(leaks)}`,
        );
        check(
            `incomplete draft ${JSON.stringify(draft.typed)}: no visible element in the field paints the source`,
            (mid?.paintedSource?.length ?? -1) === 0,
            JSON.stringify(mid?.paintedSource?.slice(0, 2)),
        );
        midInvalid = mid;
    }

    check(
        'invalid intermediate draft keeps the last typeset, paints no source',
        midInvalid?.editing === true &&
            (midInvalid?.paintedSourceAnywhere?.length ?? -1) === 0 &&
            (midInvalid?.liveKatex ?? 0) > 0,
        JSON.stringify({ editing: midInvalid?.editing, liveKatex: midInvalid?.liveKatex, painted: midInvalid?.paintedSourceAnywhere?.slice(0, 2) }),
    );

    await page.keyboard.press('Enter');
    await sleep(300);
    const invalid = await page.evaluate((nid) => {
        const nodeEl = document.querySelector(`[data-testid="math-expression-node"][data-node-id="${nid}"]`);
        const field = nodeEl?.querySelector('[data-testid="math-field"]');
        return {
            error: nodeEl?.querySelector('[data-testid="math-error"]')?.textContent?.trim() ?? null,
            invalid: field?.classList.contains('invalid') ?? false,
            katex: field?.querySelectorAll('.katex').length ?? 0,
            previews: document.querySelectorAll('.math-preview').length,
            // No visible element (nor any text node) carries the raw source.
            paintsSource: (field?.textContent ?? '').includes('sqrt('),
        };
    }, mainMathId);
    check('invalid expression shows the error and marks the field', invalid.invalid && invalid.error != null && invalid.error.length > 0, JSON.stringify(invalid));
    check('committed-invalid shows no typeset and never the raw source', invalid.katex === 0 && invalid.previews === 0 && invalid.paintsSource === false, JSON.stringify(invalid));

    // Restore a valid expression so the final screenshots are representative.
    // force:true for the same KaTeX hit-target reason as section 8 above;
    // scoped to the main node for the same NodeOrderKeeper reason.
    await page.locator(`[data-testid="math-expression-node"][data-node-id="${mainMathId}"] [data-testid="math-field-rendered"]`).first().click({ force: true });
    await page.locator('[data-testid="math-field-source"]').first().fill(EXPRESSION);
    await page.keyboard.press('Enter');
    await sleep(300);
    await shot('06-final');

    // 9. Node chrome (feat-05): the collapse control sits on the LEFT of the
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
    const untouched = await page.evaluate(() => {
        const node = window.editor.getNodes().find((n) => n.source === 'sqrt(x^2 + y^2) / PI');
        return {
            title: node?.getTitle?.() ?? null,
            explicit: typeof node?.getExplicitTitle === 'function' ? node.getExplicitTitle() : 'no accessor',
        };
    });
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
        JSON.stringify({ url: URL, expression: EXPRESSION, checks, failures, consoleErrors, final: state }, null, 2),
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
} finally {
    await browser.close().catch(() => {});
    shutdown();
}

if (failures.length > 0) {
    console.error(`MATH-FIELD FAIL: ${failures.join(' | ')}`);
    process.exitCode = 1;
} else {
    console.log('MATH-FIELD PASS');
}
