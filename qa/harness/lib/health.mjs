/**
 * Mandatory page-health assertions for every QA harness.
 *
 * Why this exists: a harness that measures geometry, contrast or layout can
 * pass while the page underneath it threw. Four CI-gating harnesses
 * (collapsed-grid, defect-checks, node-chrome, search-menu) listened to
 * neither `console` nor `pageerror`, so a console error on boot produced a
 * green verdict. Verified by injecting `console.error` into the app entry:
 * collapsed-grid printed PASS.
 *
 * The contract every harness owes, in one line:
 *
 *     const health = attachHealth(page);
 *     ... checks ...
 *     health.report(check);          // folds two assertions into your own list
 *
 * Attach the listeners as early as possible (straight after `newPage`), so an
 * error thrown during boot is captured.
 *
 * New harnesses should use `lib/report.mjs` instead: `createReporter().watch()`
 * + `.assertClean()` provide the same two assertions plus a uniform
 * `report.json`.
 */

/**
 * Attach console/pageerror listeners to a Playwright page.
 *
 * @param {import('playwright-core').Page} page
 * @param {{ label?: string, captureVueWarnings?: boolean }} [options]
 * @returns {{
 *   consoleErrors: string[], pageErrors: string[], vueWarnings: string[],
 *   clean: () => boolean,
 *   report: (check: (name: string, ok: boolean, detail?: string) => unknown) => boolean,
 * }}
 */
export function attachHealth(page, { label = 'health', captureVueWarnings = false } = {}) {
    hideVueDevToolsOverlay(page);
    const consoleErrors = [];
    const pageErrors = [];
    const vueWarnings = [];

    page.on('console', (msg) => {
        const text = msg.text();
        if (msg.type() === 'error') consoleErrors.push(text.slice(0, 500));
        else if (captureVueWarnings && msg.type() === 'warning' && /\[Vue warn\]/.test(text)) {
            // Vue warnings are how a missing prop or unknown component shows up;
            // they are not console.error, so an errors-only check misses them.
            vueWarnings.push(text.slice(0, 500));
        }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err?.message ?? err).slice(0, 500)));

    const clean = () => consoleErrors.length === 0 && pageErrors.length === 0;

    return {
        consoleErrors,
        pageErrors,
        vueWarnings,
        clean,
        /** Push the two mandatory assertions into a harness's own check list. */
        report(check) {
            check(`${label}: no console errors`, consoleErrors.length === 0,
                consoleErrors.slice(0, 3).join(' | ') || 'none');
            check(`${label}: no page errors`, pageErrors.length === 0,
                pageErrors.slice(0, 3).join(' | ') || 'none');
            return clean();
        },
    };
}

/**
 * Defensive hide for the Vue DevTools pill (.vue-devtools__anchor-btn).
 *
 * The primary fix is QA_NO_DEVTOOLS=1 (dev-server.mjs / vite.config.ts), but
 * CI can point harnesses at a workflow-started dev server via QA_URL that we
 * did not boot and that does not have the variable set. Hiding the pill keeps
 * it out of screenshots taken against such foreign servers.
 *
 * @param {import('playwright-core').Page} page
 */
export function hideVueDevToolsOverlay(page) {
    // addInitScript runs on every navigation, so the style lands even though
    // attachHealth is typically called before the first goto().
    page.addInitScript(() => {
        const inject = () => {
            const parent = document.head || document.documentElement;
            if (!parent) return; // document not ready yet; DOMContentLoaded retries
            if (document.getElementById('qa-hide-vue-devtools')) return;
            const style = document.createElement('style');
            style.id = 'qa-hide-vue-devtools';
            style.textContent = '.vue-devtools__anchor-btn{display:none!important}';
            parent.appendChild(style);
        };
        inject();
        document.addEventListener('DOMContentLoaded', inject, { once: true });
    }).catch(() => { /* best effort: page may already be closed */ });
}

/** Throw-style variant for harnesses without a check() helper. */
export function assertHealthy(health, name = 'page') {
    const problems = [
        ...health.consoleErrors.map((e) => `console error: ${e}`),
        ...health.pageErrors.map((e) => `uncaught: ${e}`),
    ];
    if (problems.length > 0) {
        throw new Error(`${name} is not clean: ${problems.slice(0, 3).join(' | ')}`);
    }
}
