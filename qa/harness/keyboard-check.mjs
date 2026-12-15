#!/usr/bin/env node
// Keyboard / interaction utility check (qa:keyboard).
//
// The UI harnesses exercised clicks and menus; nothing asserted the keyboard
// and focus plumbing that the new menus, clipboard and math field depend on.
// Every check here drives the real app with real key presses and reads state
// back from the live DOM/editor:
//
//   1. focus in an input/textarea/select suppresses every command (Delete,
//      Backspace, Ctrl+B) — a shortcut must never fire while typing;
//   2. Ctrl+C with a live text selection is left to the browser (copy event not
//      prevented), and Ctrl+C with no text selection copies the node selection
//      (copy event prevented);
//   3. Delete and Backspace both delete the selected node;
//   4. a repeated keydown (event.repeat) does not run a command twice;
//   5. Escape cancels an abandoned wire drag and the next drag works again;
//   6. shortcut chips follow the live binding: rebinding Search actions to
//      Ctrl+K updates the bottom bar and the palette header, Ctrl+K opens it
//      and F3 no longer does;
//   7. accessibility: context-menu rows have accessible names, the action
//      palette rows expose role=option + aria-selected, and the math node's
//      collapse button has a name, aria-expanded and a focus ring.
//
// Dev server: own port 5237 via qa/harness/lib/dev-server.mjs (reclaims the
// port, refuses a foreign QA_URL, always cleans up).
import { chromium } from 'playwright-core';
import { ensureServer } from './lib/dev-server.mjs';
import { createReporter } from './lib/report.mjs';
import { ownOutputDir } from './own-output.mjs';

const OUT = 'tmp/qa-runs/keyboard/';
ownOutputDir(OUT);
const server = await ensureServer({ port: 5237, label: 'keyboard' });
const URL = server.url;
const reporter = createReporter({ name: 'keyboard-check', outDir: OUT, url: URL });
const check = (name, ok, detail = '') => reporter.check(name, ok, detail);
const defect = (name, ok, detail = '') => reporter.defect(name, ok, detail);
// The a11y/keybinding checks below measure a contract the product does not meet
// yet (recorded in qa/known-defects.json with the same labels). `defect()`
// prints KNOWN instead of FAIL and leaves the run green, and it FAILS as
// 'stale known-defect entry' the moment one of them starts passing — so a fix
// forces the registry entry to be removed instead of rotting silently.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (name) => page.screenshot({ path: `${OUT}${name}.png` });

const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable',
    args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
reporter.watch(page);

const nodeCount = () => page.evaluate(() => window.editor.getNodes().length);
const idleCanvas = () => page.evaluate(() => !document.querySelector('main.rete')?.classList.contains('pseudo-connection-active'));

async function reload() {
    await page.goto(URL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.querySelectorAll('.node').length >= 4 && window.editor != null, null, { timeout: 30000 });
    await sleep(700);
}

/** Click the first node whose title matches, by its header (a real click). */
async function selectNode(title) {
    const header = page.locator('.node').filter({ hasText: title }).first().locator('.node-title').first();
    await header.click();
    await sleep(250);
}

/** Open the real Add-node palette and insert a math node. */
async function addMathNode() {
    await page.mouse.click(700, 620);
    await page.keyboard.press('Shift+A');
    await page.locator('.palette[role="dialog"]').waitFor({ state: 'visible', timeout: 10000 });
    await page.locator('.palette-search').fill('math');
    await page.locator('.palette-item', { hasText: 'Math expression' }).first().click();
    await page.locator('.palette[role="dialog"]').waitFor({ state: 'hidden', timeout: 10000 });
    await sleep(500);
}

try {
    // ── 1. Typing targets suppress every command ────────────────────────────
    await reload();
    const before = await nodeCount();
    await selectNode('Chamfer');
    const selected = await page.evaluate(() => document.querySelectorAll('.node .selected, .node.selected').length);
    check('a node can be selected by clicking its header', selected > 0, `${selected} selected`);

    // Focus the action palette's search field: Delete / Backspace / Ctrl+B must
    // be text editing, not commands.
    await page.keyboard.press('F3');
    await page.locator('.actions-search').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.actions-search').click();
    await page.locator('.actions-search').fill('chamfer');
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Control+b');
    await sleep(300);
    const afterTyping = await nodeCount();
    check('Delete/Backspace/Ctrl+B in a focused search input run no command',
        afterTyping === before, `${before} -> ${afterTyping} nodes`);
    check('the search field keeps its text after those keys',
        (await page.locator('.actions-search').inputValue()) === 'chamfe',
        await page.locator('.actions-search').inputValue());
    await page.keyboard.press('Escape');
    await sleep(300);

    // Same for the structured math editor: the MathLive <math-field> is a
    // typing target, so Backspace/Delete must edit the formula, not the graph.
    await addMathNode();
    const mathField = page.locator('[data-testid="math-field-rendered"]').first();
    await mathField.click();
    const mf = page.locator('[data-testid="math-field-element"]').first();
    await mf.waitFor({ state: 'visible', timeout: 10000 });
    await mf.click();
    await page.keyboard.type('1+2');
    await sleep(300);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Delete');
    await sleep(300);
    const mathState = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="math-field-element"]');
        const node = (window.editor?.getNodes?.() ?? []).find((n) => n.type === 'math-expression');
        let latex = null;
        try { latex = el?.getValue?.('latex') ?? null; } catch { latex = null; }
        return { latex, source: node?.source ?? null };
    });
    check('Backspace/Delete edit the math widget instead of deleting nodes',
        (await nodeCount()) === before + 1 && mathState.source === '1 + 2' && mathState.latex === '1+',
        JSON.stringify(mathState));
    await page.keyboard.press('Enter');
    await sleep(300);
    await shot('01-typing-targets');

    // ── 2. Ctrl+C and the browser's own copy ────────────────────────────────
    // `body { user-select: none }` keeps the canvas unselectable, so the only
    // place a user can select text is a reading pane (docs body / log entry).
    // Ctrl+C there must copy that text, not the node selection.
    await reload();
    await page.evaluate(() => {
        window.__keys = { copyKeydown: null, copy: 0, selection: null };
        document.addEventListener('keydown', (event) => {
            if (event.key === 'c') setTimeout(() => { window.__keys.copyKeydown = event.defaultPrevented; }, 0);
        }, true);
        document.addEventListener('copy', () => { window.__keys.copy += 1; });
    });
    await selectNode('Chamfer');
    await page.locator('button[aria-label="Documentation"]').click();
    await page.locator('.docs-body').first().waitFor({ state: 'visible', timeout: 5000 });
    await sleep(400);
    const textSelected = await page.evaluate(() => {
        const body = document.querySelector('.docs-body');
        if (body == null) return { ok: false, reason: 'no docs body' };
        const range = document.createRange();
        range.selectNodeContents(body);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return { ok: selection.toString().trim() !== '', length: selection.toString().length, selectable: getComputedStyle(body).userSelect };
    });
    defect('documentation text can be selected (reading panes opt out of user-select: none)',
        textSelected.ok === true, JSON.stringify(textSelected));
    await page.keyboard.press('Control+c');
    await sleep(300);
    const copyState = await page.evaluate(() => ({ ...window.__keys, selection: (window.getSelection()?.toString() ?? '').length }));
    check('Ctrl+C with docs text selected is not intercepted by the app',
        copyState.copyKeydown === false && copyState.copy === 1, JSON.stringify(copyState));
    defect('the text selection survives Ctrl+C', copyState.selection > 0, `chars=${copyState.selection}`);

    // Same key, no text selection, a node selected: the app owns it.
    await page.evaluate(() => {
        window.getSelection()?.removeAllRanges();
        window.__keys = { copyKeydown: null, copy: 0, selection: null };
    });
    await page.keyboard.press('Escape');
    await sleep(400);
    await selectNode('Chamfer');
    await page.keyboard.press('Control+c');
    await sleep(300);
    const nodeCopy = await page.evaluate(() => window.__keys);
    check('Ctrl+C with a node selection is handled by the app (keydown prevented)',
        nodeCopy.copyKeydown === true, JSON.stringify(nodeCopy));
    await shot('02-copy');

    // ── 3. Delete and Backspace delete the selected node ────────────────────
    await reload();
    const start = await nodeCount();
    await selectNode('Chamfer');
    await page.keyboard.press('Delete');
    await sleep(400);
    const afterDelete = await nodeCount();
    check('Delete removes the selected node', afterDelete === start - 1, `${start} -> ${afterDelete}`);

    await selectNode('Chamfer');
    await page.keyboard.press('Backspace');
    await sleep(400);
    const afterBackspace = await nodeCount();
    defect('Backspace removes the selected node (macOS delete key)', afterBackspace === afterDelete - 1,
        `${afterDelete} -> ${afterBackspace}`);
    await shot('03-delete-backspace');

    // ── 3b. Undo/redo restore structural changes (usability P0 #1) ─────────
    await reload();
    const undoStart = await nodeCount();
    await selectNode('Chamfer');
    await page.keyboard.press('Delete');
    await sleep(500);
    check('Undo setup: Delete removes the node', (await nodeCount()) === undoStart - 1, `${undoStart} -> ${await nodeCount()}`);
    await page.keyboard.press('Control+z');
    await sleep(1200);
    check('Ctrl+Z undoes the delete', (await nodeCount()) === undoStart, `${await nodeCount()} nodes`);
    await page.keyboard.press('Control+Shift+Z');
    await sleep(1200);
    check('Ctrl+Shift+Z redoes the delete', (await nodeCount()) === undoStart - 1, `${await nodeCount()} nodes`);
    await page.keyboard.press('Control+y');
    await sleep(600);
    check('Ctrl+Y at the newest state is a no-op', (await nodeCount()) === undoStart - 1, `${await nodeCount()} nodes`);
    await shot('03b-undo-redo');

    // ── 4. Key repeat must not run a command twice ──────────────────────────
    await reload();
    await selectNode('Chamfer');
    await page.keyboard.press('Control+c');
    await sleep(200);
    const beforeRepeat = await nodeCount();
    await page.evaluate(() => {
        const repeat = new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, repeat: true, bubbles: true, cancelable: true });
        document.body.dispatchEvent(repeat);
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, repeat: true, bubbles: true, cancelable: true }));
    });
    await sleep(400);
    check('a repeated Ctrl+V keydown does not paste again',
        (await nodeCount()) === beforeRepeat, `${beforeRepeat} -> ${await nodeCount()} nodes`);
    await page.evaluate(() => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await sleep(500);
    check('a fresh Ctrl+V keydown still pastes once',
        (await nodeCount()) === beforeRepeat + 1, `${beforeRepeat} -> ${await nodeCount()} nodes`);
    await shot('04-key-repeat');

    // ── 5. Escape cancels an abandoned wire drag ────────────────────────────
    await reload();
    const socket = await page.evaluate(() => {
        const el = document.querySelector('.node [data-testid="output-socket"] .snap-target');
        if (el == null) return null;
        const box = el.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    // An empty canvas point: below every node, inside the rete container.
    const emptyPoint = await page.evaluate(() => {
        const canvas = document.querySelector('main.rete');
        if (canvas == null) return null;
        const area = canvas.getBoundingClientRect();
        const lowest = Math.max(0, ...[...document.querySelectorAll('.node')].map((n) => n.getBoundingClientRect().bottom));
        const y = Math.min(area.bottom - 80, Math.max(lowest + 60, area.top + 200));
        const x = area.left + 120;
        const hit = document.elementFromPoint(x, y);
        return { x, y, hit: hit?.className?.toString?.() ?? null, onCanvas: hit != null && hit.closest('.node') == null };
    });
    check('an empty canvas point is available for the abandoned-drop test',
        emptyPoint != null && emptyPoint.onCanvas === true, JSON.stringify(emptyPoint));
    check('a socket hit area is on screen for the drag test', socket != null);
    if (socket != null && emptyPoint != null) {
        // (a) Drop a wire on empty canvas: the flow must not stay active.
        await page.mouse.move(socket.x, socket.y);
        await page.mouse.down();
        await page.mouse.move(socket.x + 60, socket.y + 40, { steps: 10 });
        await sleep(250);
        await page.mouse.move(emptyPoint.x, emptyPoint.y, { steps: 20 });
        await page.mouse.up();
        await sleep(400);
        check('dropping a wire on empty canvas leaves no pseudo-connection active', await idleCanvas(),
            'main.rete.pseudo-connection-active');

        // (b) Escape while a drag is in flight cancels it. This is the path that
        // used to leave rete's `currentFlow` set (a drop on a node body did the
        // same), which then swallowed every later socket press.
        await page.mouse.move(socket.x, socket.y);
        await page.mouse.down();
        await page.mouse.move(socket.x + 50, socket.y + 30, { steps: 10 });
        await sleep(250);
        const dragging = !(await idleCanvas());
        check('a wire drag is in flight before Escape', dragging);
        await page.keyboard.press('Escape');
        await sleep(250);
        defect('Escape cancels the wire drag in flight', await idleCanvas(), 'main.rete.pseudo-connection-active');
        await page.mouse.up();
        await sleep(250);

        // (c) And wiring still works afterwards: a stuck flow used to swallow it.
        await page.mouse.move(socket.x, socket.y);
        await page.mouse.down();
        await page.mouse.move(socket.x + 50, socket.y + 30, { steps: 10 });
        await sleep(250);
        check('a new wire drag starts after Escape', !(await idleCanvas()));
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await sleep(200);
        await shot('05-escape-wire');
    }

    // ── 6. Chips follow the live binding ────────────────────────────────────
    await reload();
    const defaultChip = await page.locator('.btn-keycap').first().innerText();
    check('the Search button shows the default binding', defaultChip.trim() === 'F3', defaultChip);

    await page.keyboard.press('Control+,');
    await page.locator('.settings').waitFor({ state: 'visible', timeout: 5000 });
    await sleep(300);

    // ── 6a. The dialog's own layout ─────────────────────────────────────────
    // Measured before the fix (1400x700): the card itself was the scroll
    // container (scrollHeight 1531 vs clientHeight 650, header at y=-840 once
    // focus scrolled to Done), the last row ended at y=1421 — 745px below the
    // viewport — and the Done/Cancel row scrolled away with the content. The
    // card must fit inside the viewport and only its body may scroll, with the
    // header and the actions row pinned.
    const layout = await page.evaluate(() => {
        const panel = document.querySelector('.app-dialog--wide');
        const body = panel.querySelector('.app-dialog-body');
        const head = () => document.querySelector('.app-dialog-header').getBoundingClientRect();
        const bar = () => document.querySelector('.app-dialog-actions').getBoundingClientRect();
        body.scrollTop = 0;
        const headerAtTop = head().top;
        body.scrollTop = body.scrollHeight;
        const bb = body.getBoundingClientRect();
        const rows = [...document.querySelectorAll('.settings-row')];
        const last = rows[rows.length - 1].getBoundingClientRect();
        const foot = document.querySelector('.settings-footer').getBoundingClientRect();
        const pr = panel.getBoundingClientRect();
        const actions = bar();
        return {
            viewport: { w: innerWidth, h: innerHeight },
            panel: { top: pr.top, bottom: pr.bottom, scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight },
            body: { top: bb.top, bottom: bb.bottom, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight },
            scrolledToEnd: Math.abs(body.scrollTop - (body.scrollHeight - body.clientHeight)) <= 1,
            lastRow: { label: (rows[rows.length - 1].querySelector('.settings-label')?.textContent ?? '').trim(), top: last.top, bottom: last.bottom },
            footer: { top: foot.top, bottom: foot.bottom },
            actions: { top: actions.top, bottom: actions.bottom },
            headerPinned: Math.abs(head().top - headerAtTop) < 1 && headerAtTop >= 0,
        };
    });
    const L = layout;
    const clipping = [
        ['card inside the viewport with a margin', L.panel.top >= 8 && L.panel.bottom <= L.viewport.h - 8 && L.panel.top >= 0],
        ['card itself does not scroll (no double scrollbar)', L.panel.scrollHeight <= L.panel.clientHeight + 1],
        ['the body is the scroller and was scrolled to its end', L.body.scrollHeight > L.body.clientHeight + 1 && L.scrolledToEnd],
        ['last settings row fully inside the body', L.lastRow.top >= L.body.top - 1 && L.lastRow.bottom <= L.body.bottom + 1],
        ['settings footer fully inside the body', L.footer.top >= L.body.top - 1 && L.footer.bottom <= L.body.bottom + 1],
        ['actions row below the body, inside the viewport', L.actions.top >= L.body.bottom - 1 && L.actions.bottom <= L.viewport.h - 1],
        ['header pinned above the body', L.headerPinned],
    ];
    const broken = clipping.filter(([, ok]) => !ok).map(([name]) => name);
    check('the settings dialog clips nothing: last row and footer inside the scrolling body, actions row inside the viewport',
        broken.length === 0,
        broken.length === 0
            ? `card ${L.panel.top.toFixed(0)}..${L.panel.bottom.toFixed(0)} of ${L.viewport.h}, body ${L.body.top.toFixed(0)}..${L.body.bottom.toFixed(0)} (${L.body.clientHeight}/${L.body.scrollHeight}), last row "${L.lastRow.label}" ${L.lastRow.top.toFixed(0)}..${L.lastRow.bottom.toFixed(0)}, footer ..${L.footer.bottom.toFixed(0)}, actions ${L.actions.top.toFixed(0)}..${L.actions.bottom.toFixed(0)}`
            : `broken: ${broken.join('; ')} — ${JSON.stringify(L)}`);

    // Both modifier pickers: no clipping, and room for the longest option plus
    // the arrow, measured with each element's own computed font (canvas
    // measureText) instead of eyeballing. Before the fix: clientWidth 62 for a
    // 45px label with an ~20px UA arrow inside it.
    const ARROW_RESERVE = 20;
    const selects = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        return [...document.querySelectorAll('.settings-select')].map((el) => {
            const cs = getComputedStyle(el);
            ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            let labelWidth = 0;
            let label = '';
            for (const option of el.options) {
                const w = ctx.measureText(option.textContent.trim()).width;
                if (w > labelWidth) { labelWidth = w; label = option.textContent.trim(); }
            }
            return {
                value: el.value,
                clientWidth: el.clientWidth,
                scrollWidth: el.scrollWidth,
                padLeft: parseFloat(cs.paddingLeft),
                padRight: parseFloat(cs.paddingRight),
                font: ctx.font,
                widestOption: label,
                labelWidth: Math.round(labelWidth * 100) / 100,
            };
        });
    });
    const selectFaults = selects.flatMap((s) => {
        const need = s.labelWidth + ARROW_RESERVE + s.padLeft + s.padRight;
        const faults = [];
        if (s.scrollWidth > s.clientWidth + 1) faults.push(`${s.value}: content clipped (scrollWidth ${s.scrollWidth} > clientWidth ${s.clientWidth})`);
        if (s.clientWidth < need) faults.push(`${s.value}: ${s.clientWidth}px client < ${need}px needed (label ${s.labelWidth} + arrow ${ARROW_RESERVE} + padding ${s.padLeft}/${s.padRight})`);
        if (s.padRight < ARROW_RESERVE) faults.push(`${s.value}: padding-right ${s.padRight} < arrow reserve ${ARROW_RESERVE}`);
        return faults;
    });
    check('both modifier selects fit their longest label plus the arrow',
        selects.length === 2 && selectFaults.length === 0,
        selects.length !== 2 ? `found ${selects.length} selects`
            : (selectFaults.length === 0
                ? selects.map((s) => `${s.value}: client ${s.clientWidth} >= ${s.labelWidth}+${ARROW_RESERVE}+${s.padLeft}+${s.padRight}, scrollWidth ${s.scrollWidth}/${s.clientWidth}`).join(' | ')
                : selectFaults.join('; ')));

    // "Not bound" is a placeholder list (OMITTED_COMMANDS is empty): an
    // orphaned heading over nothing is noise, so the whole section is omitted.
    const omitted = await page.evaluate(() => ({
        headings: [...document.querySelectorAll('.settings-heading')].map((h) => h.textContent.trim()),
        sections: document.querySelectorAll('#settings-omitted, [aria-labelledby="settings-omitted"]').length,
    }));
    check('the "Not bound" section is absent while OMITTED_COMMANDS is empty',
        omitted.sections === 0 && !omitted.headings.includes('Not bound'),
        `sections=${omitted.sections} headings=${JSON.stringify(omitted.headings)}`);

    const row = page.locator('.settings-row').filter({ hasText: 'Search actions' }).first();
    await row.locator('button', { hasText: 'Rebind' }).click();
    await page.keyboard.press('Control+k');
    await sleep(300);
    const captured = await row.locator('.settings-keycap').first().innerText();
    check('the settings dialog captured Ctrl+K for Search actions', captured.trim() === 'Ctrl+K', captured);

    // Reset is only meaningful on a row that differs from its default: before
    // the fix all 15 rows carried one (30 buttons of noise, and a rebound row
    // looked exactly like a default one).
    const resetRows = await page.evaluate(() => [...document.querySelectorAll('.settings-row')]
        .filter((r) => r.querySelector('.settings-keycap') && r.querySelector('.settings-btn--ghost'))
        .map((r) => (r.querySelector('.settings-label')?.textContent ?? '').trim()));
    check('Reset shows only on the rebound row, not on rows still at their default',
        resetRows.length === 1 && resetRows[0] === 'Search actions',
        `rows with Reset: ${JSON.stringify(resetRows)}`);

    // The bottom of the dialog, with the last row and the actions row in view.
    await page.evaluate(() => { const b = document.querySelector('.app-dialog--wide .app-dialog-body'); b.scrollTop = b.scrollHeight; });
    await sleep(250);
    await shot('06-settings-dialog');
    await page.keyboard.press('Escape');
    await sleep(400);

    defect('the bottom-bar keycap updates to the new binding',
        (await page.locator('.btn-keycap').first().innerText()).trim() === 'Ctrl+K',
        await page.locator('.btn-keycap').first().innerText());
    await page.keyboard.press('F3');
    await sleep(400);
    check('the old F3 binding no longer opens the action palette',
        (await page.locator('.actions').count()) === 0);
    await page.keyboard.press('Control+k');
    await sleep(500);
    const paletteOpen = (await page.locator('.actions').count()) > 0;
    check('the new Ctrl+K binding opens the action palette', paletteOpen);
    if (paletteOpen) {
        defect('the palette header keycap shows the live binding',
            (await page.locator('.actions-header .actions-keycap').innerText()).trim() === 'Ctrl+K',
            await page.locator('.actions-header .actions-keycap').innerText());
        defect('the Search actions row shows the same live binding',
            (await page.locator('.actions-item', { hasText: 'Search actions' }).first().locator('.actions-keycap').innerText()).trim() === 'Ctrl+K');
        await page.keyboard.press('Escape');
        await sleep(300);
    }
    await shot('06-live-chips');

    // Reset so the run leaves no persisted rebinding behind.
    await page.keyboard.press('Control+,');
    await page.locator('.settings').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.settings-row').filter({ hasText: 'Search actions' }).first()
        .locator('button', { hasText: 'Reset' }).click();
    await sleep(200);
    await page.keyboard.press('Escape');
    await sleep(300);
    check('reset restores the F3 chip',
        (await page.locator('.btn-keycap').first().innerText()).trim() === 'F3',
        await page.locator('.btn-keycap').first().innerText());

    // ── 7. Accessibility names, roles and focus rings ───────────────────────
    await reload();
    await page.mouse.click(700, 500, { button: 'right' });
    await page.locator('[rete-context-menu]').waitFor({ state: 'visible', timeout: 5000 });
    const rows = await page.evaluate(() => [...document.querySelectorAll('[rete-context-menu] [role="menuitem"]')].map((el) => ({
        name: (el.querySelector('.content')?.textContent ?? '').trim(),
        id: el.id,
        haspoup: el.getAttribute('aria-haspopup'),
    })));
    check('the context menu has rows', rows.length > 0, `${rows.length} rows`);
    check('every context-menu row has an accessible name',
        rows.length > 0 && rows.every((r) => r.name !== ''), rows.filter((r) => r.name === '').length + ' unnamed');
    const categoryRow = rows.find((r) => r.name === 'Math');
    defect('a category row advertises its submenu (aria-haspopup)', categoryRow?.haspoup === 'menu', JSON.stringify(categoryRow));
    await page.keyboard.press('Escape');
    await sleep(300);

    await page.keyboard.press('F3');
    await page.locator('.actions-list').waitFor({ state: 'visible', timeout: 5000 });
    const options = await page.evaluate(() => {
        const list = document.querySelector('.actions-list');
        const active = list?.querySelector('.actions-item--active');
        return {
            role: list?.getAttribute('role') ?? null,
            options: list?.querySelectorAll('[role="option"]').length ?? 0,
            selected: active?.getAttribute('aria-selected') ?? null,
            label: list?.getAttribute('aria-label') ?? null,
        };
    });
    check('the action palette list is a labelled listbox', options.role === 'listbox' && (options.label ?? '') !== '', JSON.stringify(options));
    check('every palette row is an option and the active one is aria-selected',
        options.options > 0 && options.selected === 'true', JSON.stringify(options));
    await page.keyboard.press('Escape');
    await sleep(300);

    // Math node: the collapse button must have a name, an expanded state and a
    // visible focus ring when focused from the keyboard.
    await addMathNode();
    // The button carries no test id on master (class `.math-toggle` only), so
    // match the class and accept a test id if one is ever added. Asserting a
    // selector that does not exist produced an opaque 5s timeout instead of the
    // four measured a11y gaps below.
    const toggle = page
        .locator('[data-testid="math-expression-node"] [data-testid="math-toggle"], [data-testid="math-expression-node"] .math-toggle')
        .first();
    await toggle.waitFor({ state: 'visible', timeout: 5000 });
    const toggleA11y = await toggle.evaluate((el) => ({
        label: el.getAttribute('aria-label'),
        expanded: el.getAttribute('aria-expanded'),
        text: (el.textContent ?? '').trim(),
    }));
    defect('the math collapse button has an accessible name (not the glyph)',
        (toggleA11y.label ?? '') === 'Collapse math expression' && toggleA11y.text !== (toggleA11y.label ?? ''),
        JSON.stringify(toggleA11y));
    defect('the math collapse button exposes aria-expanded', toggleA11y.expanded === 'true', String(toggleA11y.expanded));
    // Focus from the keyboard (Tab) so :focus-visible applies.
    await toggle.evaluate((el) => el.focus());
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await sleep(200);
    const ring = await toggle.evaluate((el) => {
        const style = getComputedStyle(el);
        return { focused: el === document.activeElement, fv: el.matches(':focus-visible'), width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor };
    });
    defect('the math collapse button shows a focus ring when keyboard-focused',
        ring.focused && ring.fv && ring.style === 'solid' && ring.width === '2px', JSON.stringify(ring));
    await toggle.click();
    await sleep(250);
    defect('the math collapse button reports the collapsed state',
        (await toggle.getAttribute('aria-expanded')) === 'false', String(await toggle.getAttribute('aria-expanded')));
    await shot('07-a11y');

    reporter.assertClean({ ignoreWarnings: [/\[Vue warn\]: Missing required prop: "(width|height)"/] });
} catch (error) {
    reporter.failures.push(`harness error: ${error.message}`);
    console.error('KEYBOARD ERROR:', error.stack ?? error.message);
    try { await shot('99-error'); } catch { /* page may be closed */ }
} finally {
    await browser.close().catch(() => {});
    server.stop();
}

process.exit(reporter.finish());
