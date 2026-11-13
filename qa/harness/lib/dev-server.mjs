/**
 * Shared dev-server bootstrap for the permanent QA harnesses.
 *
 * Why this exists: every check used to carry its own copy of
 * "if (!reachable()) start vite", each on a different port, and the port was
 * not owned. Two worktrees of this repo therefore raced for the same port and
 * a check could silently test the *other* worktree's build and pass. A green
 * harness that exercised a different checkout is worse than a red one.
 * Measured: with a real drag deliberately broken in this worktree,
 * `QA_URL=<another checkout> pnpm qa:math-field` reported PASS 50/50.
 *
 * Rules enforced here:
 *  - No explicit QA_URL: reclaim the port (kill whatever listens), then start
 *    vite from THIS worktree (the lib's own repo root, never process.cwd()).
 *  - Explicit QA_URL: verify WHICH checkout the server is serving, via the
 *    `/__qa-identity` endpoint registered in vite.config.ts, and refuse
 *    anything but this worktree.
 *  - Cleanup is registered once and is idempotent: SIGINT/SIGTERM/exit and an
 *    explicit stop() all kill the child we spawned and anything left on the
 *    port.
 *
 * The identity check is an endpoint, not a path probe, on purpose. Vite's
 * `server.fs.allow` spans the whole pnpm workspace, which contains
 * `.worktrees/`, so probing `/onshape-node-editor/@fs<this-worktree>/…` answers
 * 200 on a FOREIGN worktree's server too (measured) — that probe cannot tell
 * two checkouts apart, which silently disables the guard. The endpoint reports
 * the repo root the server was started from, for both `vite` (dev) and
 * `vite preview` (built artifacts).
 *
 * Escape hatch: `QA_ALLOW_UNVERIFIED=1` downgrades "cannot verify" to a
 * warning, for deliberately pointing a harness at a server that does not
 * implement the endpoint (e.g. a deployed build).
 */
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/** Repo root of the worktree this file lives in (qa/harness/lib -> ../../..). */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** The app is served under this base path (vite.config.ts `base`). */
export const APP_PATH = '/onshape-node-editor/';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** True when `url` answers with a 2xx/3xx. */
export async function reachable(url, timeoutMs = 1500) {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        return res.ok;
    } catch {
        return false;
    }
}

/**
 * Ask the server which checkout it is serving (vite.config.ts `qaIdentity`).
 * @returns {Promise<{ identity: 'own'|'foreign'|'unknown', root: string|null }>}
 */
export async function worktreeIdentity(url) {
    const base = url.endsWith('/') ? url : `${url}/`;
    const probe = `${base}__qa-identity`;
    try {
        const res = await fetch(probe, { signal: AbortSignal.timeout(4000), redirect: 'follow' });
        if (!res.ok) return { identity: 'unknown', root: null };
        const body = await res.json().catch(() => null);
        if (body == null || typeof body.root !== 'string') return { identity: 'unknown', root: null };
        const root = path.resolve(body.root);
        return { identity: root === REPO_ROOT ? 'own' : 'foreign', root };
    } catch {
        return { identity: 'unknown', root: null };
    }
}

/**
 * Guard for harnesses that keep their own boot logic but still accept an
 * operator-supplied URL (QA_URL / QA_UTIL_URL / ...). Call it right after the
 * URL is resolved: a supplied URL must serve THIS worktree, or the run is
 * refused. With no URL supplied it is a no-op, so their own boot path is
 * untouched (verified: `pnpm qa:math-field` with a foreign QA_URL used to
 * report PASS 50/50 against the other checkout's build).
 *
 * @param {string} url          the URL the harness is about to drive
 * @param {{label?: string, port?: number|string, explicit?: boolean}} options
 */
export async function assertOwnServer(url, { label = 'qa', port = '?', explicit = true } = {}) {
    if (!explicit) return 'own';
    return requireOwnServer(url, label, port);
}

/** Fail loudly (and early) when an explicit QA_URL does not serve this worktree. */
async function requireOwnServer(url, label, port) {
    if (!(await reachable(url))) {
        throw new Error(
            `QA_URL is set to ${url} but nothing answers there. ` +
            `Start a server for this worktree (${REPO_ROOT}) or unset QA_URL to let ${label} own port ${port}.`,
        );
    }
    const { identity, root } = await worktreeIdentity(url);
    if (identity === 'own') return identity;

    if (identity === 'foreign') {
        throw new Error(
            `QA_URL ${url} is serving a different checkout (${root}), not this worktree (${REPO_ROOT}). ` +
            'Refusing to test another worktree\'s build — that reports this tree\'s result from another tree\'s code. ' +
            `Unset QA_URL (port ${port} will be reclaimed) or point QA_URL at this worktree's own dev server.`,
        );
    }

    const message =
        `cannot verify that ${url} serves this worktree (${REPO_ROOT}): the server does not answer ` +
        '/__qa-identity (a plain static server, or a build predating the identity endpoint).';
    if (process.env.QA_ALLOW_UNVERIFIED === '1') {
        console.warn(`note: ${message} Continuing because QA_ALLOW_UNVERIFIED=1.`);
        return identity;
    }
    throw new Error(
        `${message} Refusing to report an unverifiable target as this worktree's result. ` +
        `Unset QA_URL to let ${label} own port ${port}, or set QA_ALLOW_UNVERIFIED=1 to override.`,
    );
}

function killPort(port) {
    try {
        execFileSync('fuser', ['-k', `${port}/tcp`], { stdio: 'ignore' });
    } catch {
        // Nothing listening (or fuser missing): the spawn below reports failure.
    }
}

const cleanups = new Set();
let hooksInstalled = false;

function installHooks() {
    if (hooksInstalled) return;
    hooksInstalled = true;
    const run = () => {
        for (const fn of [...cleanups]) {
            try { fn(); } catch { /* best effort */ }
        }
        cleanups.clear();
    };
    process.on('exit', run);
    process.on('SIGINT', () => { run(); process.exit(130); });
    process.on('SIGTERM', () => { run(); process.exit(143); });
}

/**
 * Resolve a served URL for `appPath`, starting and owning a dev server when
 * QA_URL is not set. Always returns `{ url, identity, stop }`; `stop()` is
 * safe to call twice. Throws when QA_URL points at another checkout.
 */
export async function ensureServer({ port, appPath = APP_PATH, label = 'qa' }) {
    installHooks();
    const explicit = process.env.QA_URL;

    if (explicit != null && explicit !== '') {
        const url = explicit;
        const identity = await requireOwnServer(url, label, port);
        console.log(`using QA_URL ${url} (identity: ${identity})`);
        return { url, identity, stop() {} };
    }

    killPort(port);
    for (let i = 0; i < 40 && (await reachable(`http://127.0.0.1:${port}${appPath}`)); i += 1) await sleep(250);

    console.log(`starting dev server for ${REPO_ROOT} on port ${port}…`);
    const child = spawn('pnpm', ['exec', 'vite', '--port', String(port), '--host', '127.0.0.1', '--strictPort'], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
        detached: false,
        // Keep the devtools pill out of harness screenshots: vite.config.ts
        // skips vite-plugin-vue-devtools when this is set.
        env: { ...process.env, QA_NO_DEVTOOLS: '1' },
    });
    let spawnError = null;
    child.on('error', (err) => { spawnError = err; });
    // Do not let the server hold the harness's event loop open. Harnesses that
    // end with `process.exitCode = 1` instead of `process.exit(1)` would
    // otherwise hang forever after printing their verdict (measured:
    // qa:node-chrome printed NODE-CHROME PASS and never exited, so the CI step
    // would have run to its job timeout). Unref'd, the loop drains, the `exit`
    // hook above kills the child, and the harness exits with its own code.
    child.unref();

    let stop = () => {};
    stop = () => {
        if (cleanups.has(stop)) cleanups.delete(stop);
        if (child.exitCode == null && child.signalCode == null) {
            try { child.kill('SIGTERM'); } catch { /* gone */ }
        }
        killPort(port);
    };
    cleanups.add(stop);

    const url = `http://127.0.0.1:${port}${appPath}`;
    let up = false;
    for (let i = 0; i < 120 && !up; i += 1) {
        await sleep(500);
        if (spawnError != null) break;
        up = await reachable(url);
    }
    if (!up) {
        stop();
        throw new Error(
            spawnError != null
                ? `dev server failed to spawn: ${spawnError.message}`
                : `dev server did not become reachable at ${url} (port ${port})`,
        );
    }
    // The server we just started must be ours; if it is not, something else
    // grabbed the port between the kill and the bind.
    const { identity, root } = await worktreeIdentity(url);
    if (identity === 'foreign') {
        stop();
        throw new Error(`port ${port} is serving a different checkout (${root}); refusing to run ${label}`);
    }
    if (identity === 'unknown') {
        stop();
        throw new Error(`port ${port} does not answer /__qa-identity; refusing to run ${label} against an unverifiable server`);
    }
    return { url, identity, stop };
}
