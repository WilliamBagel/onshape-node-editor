/**
 * One report shape for every harness check.
 *
 * Before this, checks wrote `report.json`, `results.json` or `result.json` (or
 * nothing), so CI could only ever find the explorer's report and per-check
 * screenshots never reached the artifact. `createReporter` fixes the contract:
 * every check writes `<out>/report.json` with the same keys, always prints a
 * final `N/M checks passed` line, and exits non-zero on any failure.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './dev-server.mjs';

/**
 * Registry of defects this harness detects but must not fail CI on while the
 * owning card is open (`qa/known-defects.json`). The point is honesty, not
 * tolerance: a registered defect is printed as KNOWN and recorded in
 * report.json, an unregistered failure still fails, and a registered check
 * that starts passing fails the run so the entry cannot rot.
 */
const REGISTRY_FILE = path.join(REPO_ROOT, 'qa/known-defects.json');

function loadKnownDefects() {
    // Fail loud (#97 F13): the registry is a committed file, so a missing or
    // unreadable registry means the checkout is broken — silently treating
    // it as "no defects registered" would turn every KNOWN defect into a
    // hard failure (or worse, mask a corrupt registry as a clean run).
    if (!existsSync(REGISTRY_FILE)) {
        throw new Error(`known-defects registry missing at ${REGISTRY_FILE}; refusing to run with no defects registered`);
    }
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(REGISTRY_FILE, 'utf8'));
    } catch (error) {
        throw new Error(`known-defects registry unreadable at ${REGISTRY_FILE}: ${error.message}`);
    }
    if (!Array.isArray(parsed?.defects)) {
        throw new Error(`known-defects registry at ${REGISTRY_FILE} has no defects array; refusing to run`);
    }
    return parsed.defects;
}

export function gitRev() {
    try {
        return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    } catch {
        return null;
    }
}

export function createReporter({ name, outDir, url, extra = {} }) {
    mkdirSync(outDir, { recursive: true });
    const checks = [];
    const startedAt = new Date().toISOString();
    const knownDefects = loadKnownDefects();
    const knownByLabel = new Map();
    for (const defect of knownDefects) {
        for (const label of defect.labels ?? []) knownByLabel.set(label, defect);
    }
    const reportedDefects = [];

    const reporter = {
        name,
        outDir,
        url,
        checks,
        failures: [],
        consoleErrors: [],
        pageErrors: [],
        warnings: [],
        consoleWarnings: [],
        /** Record one assertion. Returns the boolean so callers can branch. */
        check(label, ok, detail = '') {
            const line = `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`;
            console.log(line);
            checks.push({ name: label, ok: Boolean(ok), detail: String(detail) });
            if (!ok) reporter.failures.push(label);
            return Boolean(ok);
        },
        /**
         * Assert something a registered defect is currently expected to break.
         * Failing is recorded as KNOWN (not a run failure); passing means the
         * defect is fixed and the registry entry is stale — which fails.
         */
        defect(label, ok, detail = '') {
            const entry = knownByLabel.get(label);
            if (ok && entry != null) {
                console.log(`FAIL  ${label} — known defect "${entry.id}" no longer reproduces; remove it from qa/known-defects.json`);
                checks.push({ name: label, ok: false, detail: 'stale known-defect entry' });
                reporter.failures.push(`${label} (stale known-defect entry ${entry.id})`);
                return true;
            }
            if (!ok && entry != null) {
                console.log(`KNOWN ${label} — ${detail} [${entry.id}]`);
                checks.push({ name: label, ok: false, knownDefect: entry.id, detail: String(detail) });
                if (!reportedDefects.includes(entry.id)) reportedDefects.push(entry.id);
                return false;
            }
            return reporter.check(label, ok, detail);
        },
        /** A check that cannot run because a registered defect blocks it. */
        blocked(label, reason, defectId) {
            const entry = knownDefects.find((d) => d.id === defectId);
            const allowed = entry != null && [...(entry.labels ?? []), ...(entry.blockedLabels ?? [])].includes(label);
            if (!allowed) {
                return reporter.check(label, false, `blocked without a registered defect: ${reason}`);
            }
            console.log(`BLOCK ${label} — ${reason} [${defectId}]`);
            checks.push({ name: label, ok: false, blocked: true, knownDefect: defectId, detail: String(reason) });
            if (!reportedDefects.includes(defectId)) reportedDefects.push(defectId);
            return false;
        },
        /** A check that could not run: it must fail, never silently skip. */
        skip(label, reason) {
            console.log(`SKIP  ${label} — ${reason}`);
            checks.push({ name: label, ok: false, skipped: true, detail: `skipped: ${reason}` });
            reporter.failures.push(`${label} (skipped: ${reason})`);
            return false;
        },
        /** Attach console/page listeners and keep the arrays on the reporter. */
        watch(page) {
            page.on('console', (msg) => {
                const text = msg.text();
                if (msg.type() === 'error') reporter.consoleErrors.push(text.slice(0, 500));
                else if (msg.type() === 'warning') {
                    // Vue warnings are how a missing prop/unknown component
                    // surfaces; they are not console.error, so a check that only
                    // looks at errors misses them (a real defect the math node
                    // shipped with). Other warnings are kept for diagnostics.
                    reporter.consoleWarnings.push(text.slice(0, 500));
                    if (/\[Vue warn\]/.test(text)) reporter.warnings.push(text.slice(0, 500));
                }
            });
            page.on('pageerror', (err) => reporter.pageErrors.push(String(err.message).slice(0, 500)));
            return reporter;
        },
        /** The two assertions every harness owes: no console errors, no page errors. */
        assertClean({ allowWarnings = false, ignoreWarnings = [] } = {}) {
            reporter.check('no console errors', reporter.consoleErrors.length === 0, reporter.consoleErrors.join(' | ') || 'none');
            reporter.check('no page errors', reporter.pageErrors.length === 0, reporter.pageErrors.join(' | ') || 'none');
            if (!allowWarnings) {
                const unexpected = reporter.warnings.filter((text) => !ignoreWarnings.some((re) => re.test(text)));
                reporter.check('no unexpected Vue warnings', unexpected.length === 0, unexpected.slice(0, 3).join(' | ') || 'none');
            }
        },
        finish() {
            const passed = checks.filter((c) => c.ok).length;
            const report = {
                check: name,
                worktree: REPO_ROOT,
                gitRev: gitRev(),
                url,
                startedAt,
                finishedAt: new Date().toISOString(),
                passed,
                failed: reporter.failures.length,
                total: checks.length,
                checks,
                consoleErrors: reporter.consoleErrors,
                pageErrors: reporter.pageErrors,
                warnings: reporter.warnings,
                consoleWarnings: reporter.consoleWarnings,
                knownDefects: reportedDefects,
                ...extra,
            };
            const file = path.join(outDir, 'report.json');
            writeFileSync(file, `${JSON.stringify(report, null, 1)}\n`);
            if (reporter.failures.length > 0) {
                console.log(`\n${name}: ${passed}/${checks.length} checks passed, ${reporter.failures.length} failure(s):`);
                for (const f of reporter.failures) console.log(`  - ${f}`);
                console.log(`report: ${file}`);
                return 1;
            }
            console.log(`\n${name}: ${passed}/${checks.length} checks passed`);
            console.log(`report: ${file}`);
            return 0;
        },
    };
    return reporter;
}

/** Screenshot into `<outDir>/<name>.png`, returning the relative path. */
export async function shot(page, outDir, name) {
    const file = path.join(outDir, `${name}.png`);
    try {
        await page.screenshot({ path: file });
        return path.relative(process.cwd(), file);
    } catch {
        return null;
    }
}
