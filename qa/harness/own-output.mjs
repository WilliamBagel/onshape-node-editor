/**
 * Ownership for harness output directories.
 *
 * A harness that writes into a fixed directory under tmp/qa-runs/<name>/ must
 * own that directory: if it does not purge first, an artifact from an older
 * run (e.g. a renamed report.json sitting beside this run's results.json)
 * survives and can be mistaken for this run's output. `ownOutputDir` removes
 * the directory and recreates it empty, so after the call the directory
 * contains only what this run writes.
 *
 * Safety: only directories inside <cwd>/tmp/qa-runs are purged. A custom
 * `--out` that resolves elsewhere is created but never deleted.
 */
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export function ownOutputDir(dir) {
    const resolved = path.resolve(dir);
    const qaRuns = path.resolve('tmp/qa-runs');
    if (resolved === qaRuns || resolved.startsWith(qaRuns + path.sep)) {
        rmSync(resolved, { recursive: true, force: true });
    }
    mkdirSync(resolved, { recursive: true });
    return resolved;
}
