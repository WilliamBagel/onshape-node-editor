/**
 * Upload the generated FeatureScript to a Feature Studio (issue #1).
 *
 * The graph build path ends in `generateFeatureStudioSource()`; this module is
 * what puts that string into an Onshape Feature Studio. It goes through the
 * app's own `/api` proxy by calling the vendored `FeatureStudioApi` object the
 * app already holds (`OnshapeAPI.featureStudioApi`), so nothing here talks HTTP
 * directly and the OAuth token and `X-Server` header stay on the existing path.
 *
 * Two things this module is careful about:
 *
 * 1. **The payload is byte-exact.** `contents` is the string the generator
 *    returned: no `trim()`, no BOM strip, no newline fix-up, no re-indent. The
 *    generator owns the source (DR-002), and a Feature Studio whose first
 *    character changed is a different file. `buildUpdateContentsRequest()` is
 *    the only place the body is constructed, so a test can pin it.
 * 2. **Overwrites are shown, not assumed.** The studio's current contents are
 *    read first and the caller gets a line-level diff plus a confirm callback.
 *    A studio that does not exist yet is created with `createFeatureStudio`.
 *
 * Failures carry the upstream response text *verbatim*: the `/api` proxy answers
 * errors as `text/plain`, and the vendored client throws a `ResponseError` whose
 * `.message` is the useless `"Response returned an error code"` — the body has
 * to be read off `error.response`. Issue #4 builds the real log panel; this
 * module only hands strings to a `notify` callback.
 *
 * Pure-ish: Onshape access is injected as an interface, so the whole flow is
 * exercised by unit tests against a stub (L2).
 */

import type {
    BTDocumentElementInfo,
    BTFeatureStudioContents2239,
    BTModelElementParams,
} from 'onshape-typescript-fetch';
import {
    FeatureStudioTarget,
    TargetParseResult,
    validateTarget,
} from './featurestudiotarget';

/* ------------------------------------------------------------------ *
 * Request shapes (mirrors of the vendored request interfaces)
 * ------------------------------------------------------------------ */

export interface FeatureStudioContentsRequest {
    did: string;
    wvm: string;
    wvmid: string;
    eid: string;
}

export interface UpdateFeatureStudioContentsRequest extends FeatureStudioContentsRequest {
    bTFeatureStudioContents2239?: BTFeatureStudioContents2239;
}

export interface CreateFeatureStudioRequest {
    did: string;
    /** `createFeatureStudio` takes a *workspace* id, never a version/microversion. */
    wid: string;
    bTModelElementParams: BTModelElementParams;
}

/**
 * The slice of `FeatureStudioApi` this module needs.
 *
 * Declared structurally so a stub with jest/vitest mocks satisfies it, and so
 * the real `FeatureStudioApi` (whose methods take an extra optional
 * `initOverrides` argument) is assignable without a cast.
 */
export interface FeatureStudioApiLike {
    getFeatureStudioContents(request: FeatureStudioContentsRequest): Promise<BTFeatureStudioContents2239>;
    updateFeatureStudioContents(
        request: UpdateFeatureStudioContentsRequest,
    ): Promise<BTFeatureStudioContents2239>;
    createFeatureStudio(request: CreateFeatureStudioRequest): Promise<BTDocumentElementInfo>;
}

/**
 * The one place the write body is built.
 *
 * `contents` is passed through untouched — this function is the DR-002 boundary
 * between "the generator produced this" and "Onshape is being asked to store
 * it", and any normalisation here would silently rewrite the generated file.
 */
export function buildUpdateContentsRequest(
    target: FeatureStudioTarget,
    contents: string,
): UpdateFeatureStudioContentsRequest {
    return {
        did: target.did,
        wvm: target.wvm,
        wvmid: target.wvmid,
        eid: target.eid,
        bTFeatureStudioContents2239: { contents },
    };
}

/* ------------------------------------------------------------------ *
 * Line diff
 * ------------------------------------------------------------------ */

export type DiffOp = 'same' | 'add' | 'remove';

export interface DiffRow {
    op: DiffOp;
    line: string;
}

export interface LineDiff {
    rows: DiffRow[];
    added: number;
    removed: number;
    /** True when the two texts are byte-identical (nothing to overwrite). */
    identical: boolean;
}

/** Split into lines for *display* only; the payload is never split or joined. */
function toLines(text: string): string[] {
    if (text === '') return [];
    const withoutFinalNewline = text.endsWith('\n') ? text.slice(0, -1) : text;
    return withoutFinalNewline.split('\n');
}

/** Beyond this many cells the LCS table is not worth building; fall back to a block replace. */
const LCS_CELL_LIMIT = 400_000;

/**
 * Line-level diff (LCS) between the studio's current contents and the generated
 * source. Common prefix/suffix are trimmed first, which keeps the table small
 * for the usual case of "a few nodes changed".
 */
export function diffLines(before: string, after: string): LineDiff {
    if (before === after) {
        return {
            rows: toLines(before).map((line) => ({ op: 'same' as DiffOp, line })),
            added: 0,
            removed: 0,
            identical: true,
        };
    }

    const oldLines = toLines(before);
    const newLines = toLines(after);

    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
        prefix++;
    }
    let suffix = 0;
    while (
        suffix < oldLines.length - prefix &&
        suffix < newLines.length - prefix &&
        oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
        suffix++;
    }

    const oldMiddle = oldLines.slice(prefix, oldLines.length - suffix);
    const newMiddle = newLines.slice(prefix, newLines.length - suffix);

    const rows: DiffRow[] = [];
    for (let i = 0; i < prefix; i++) rows.push({ op: 'same', line: oldLines[i] });

    const middleRows = diffMiddle(oldMiddle, newMiddle);
    rows.push(...middleRows);

    for (let i = oldLines.length - suffix; i < oldLines.length; i++) rows.push({ op: 'same', line: oldLines[i] });

    let added = 0;
    let removed = 0;
    for (const row of rows) {
        if (row.op === 'add') added++;
        else if (row.op === 'remove') removed++;
    }

    return { rows, added, removed, identical: false };
}

function diffMiddle(oldLines: string[], newLines: string[]): DiffRow[] {
    const rows: DiffRow[] = [];
    if (oldLines.length === 0) {
        return newLines.map((line) => ({ op: 'add' as DiffOp, line }));
    }
    if (newLines.length === 0) {
        return oldLines.map((line) => ({ op: 'remove' as DiffOp, line }));
    }

    if (oldLines.length * newLines.length > LCS_CELL_LIMIT) {
        // Too large for a table: report the whole block as replaced. The diff is
        // for a human to sanity-check before confirming, not for patching.
        for (const line of oldLines) rows.push({ op: 'remove', line });
        for (const line of newLines) rows.push({ op: 'add', line });
        return rows;
    }

    const rowsCount = oldLines.length;
    const colsCount = newLines.length;
    const table: number[][] = Array.from({ length: rowsCount + 1 }, () => new Array<number>(colsCount + 1).fill(0));

    for (let i = rowsCount - 1; i >= 0; i--) {
        for (let j = colsCount - 1; j >= 0; j--) {
            table[i][j] =
                oldLines[i] === newLines[j]
                    ? table[i + 1][j + 1] + 1
                    : Math.max(table[i + 1][j], table[i][j + 1]);
        }
    }

    let i = 0;
    let j = 0;
    while (i < rowsCount && j < colsCount) {
        if (oldLines[i] === newLines[j]) {
            rows.push({ op: 'same', line: oldLines[i] });
            i++;
            j++;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
            rows.push({ op: 'remove', line: oldLines[i] });
            i++;
        } else {
            rows.push({ op: 'add', line: newLines[j] });
            j++;
        }
    }
    while (i < rowsCount) rows.push({ op: 'remove', line: oldLines[i++] });
    while (j < colsCount) rows.push({ op: 'add', line: newLines[j++] });

    return rows;
}

/**
 * Render a diff for the confirmation dialog / log: unified-style markers with
 * three lines of context around each change.
 */
export function formatLineDiff(diff: LineDiff, context: number = 3): string {
    const header = '--- current Feature Studio contents\n+++ generated from the graph';

    if (diff.identical) {
        return `${header}\n(no differences)`;
    }

    const keep = new Set<number>();
    diff.rows.forEach((row, index) => {
        if (row.op === 'same') return;
        for (let offset = -context; offset <= context; offset++) {
            const target = index + offset;
            if (target >= 0 && target < diff.rows.length) keep.add(target);
        }
    });

    const body: string[] = [];
    let previousKept = -1;
    diff.rows.forEach((row, index) => {
        if (!keep.has(index)) return;
        if (previousKept < 0 && index > 0) {
            // Elided leading context: say so instead of pretending the diff starts there.
            body.push('...');
        }
        if (previousKept >= 0 && index !== previousKept + 1) {
            body.push('...');
        }
        const marker = row.op === 'add' ? '+' : row.op === 'remove' ? '-' : ' ';
        body.push(`${marker}${row.line}`);
        previousKept = index;
    });

    return [header, ...body, '', `${diff.added} line(s) added, ${diff.removed} line(s) removed`].join('\n');
}

/* ------------------------------------------------------------------ *
 * Failure description
 * ------------------------------------------------------------------ */

export interface FailureDescription {
    /** The upstream response text, verbatim, when there was one. */
    message: string;
    status?: number;
}

/**
 * Turn whatever the API layer threw into a message worth showing.
 *
 * The vendored client throws `ResponseError` for any non-2xx response; its
 * `message` is a constant string, so the useful part is the body. Over this
 * app's proxy a failed request comes back as `text/plain` containing the
 * upstream error text, which is shown as-is.
 */
export async function describeUpstreamFailure(error: unknown): Promise<FailureDescription> {
    const response = (error as { response?: { text?: () => Promise<string>; status?: number } } | undefined)
        ?.response;

    if (response != null && typeof response.text === 'function') {
        let text = '';
        try {
            text = await response.text();
        } catch {
            text = '';
        }
        const status = typeof response.status === 'number' ? response.status : undefined;
        if (typeof text === 'string' && text.length > 0) {
            return { message: text, status };
        }
        return {
            message: status === undefined ? 'Request failed with an empty response body' : `HTTP ${status} with an empty response body`,
            status,
        };
    }

    if (error instanceof Error) {
        return { message: error.message || error.name };
    }
    if (typeof error === 'string') {
        return { message: error };
    }
    try {
        return { message: JSON.stringify(error) };
    } catch {
        return { message: String(error) };
    }
}

function statusOf(error: unknown): number | undefined {
    const status = (error as { response?: { status?: number } } | undefined)?.response?.status;
    return typeof status === 'number' ? status : undefined;
}

/* ------------------------------------------------------------------ *
 * Uploader
 * ------------------------------------------------------------------ */

export type UploadStage = 'generate' | 'target' | 'api' | 'read' | 'create' | 'write';

export type UploadOutcome =
    | { status: 'uploaded'; target: FeatureStudioTarget; contents: string; created: boolean }
    | { status: 'unchanged'; target: FeatureStudioTarget; contents: string }
    | { status: 'cancelled'; target: FeatureStudioTarget; diff: LineDiff }
    | { status: 'failed'; stage: UploadStage; message: string; httpStatus?: number };

/* ------------------------------------------------------------------ *
 * Source merge
 * ------------------------------------------------------------------ */

type SegmentKind = 'import' | 'defineFeature' | 'function' | 'other';

interface SourceSegment {
    kind: SegmentKind;
    /** Exported const / function name for defineFeature / function segments. */
    name?: string;
    /** Segment text with trailing blank lines trimmed; internal text preserved. */
    text: string;
}

const IMPORT_SEGMENT_PATTERN = /^(?:[A-Za-z_]\w*::)?import\(path :/;
const DEFINE_FEATURE_PATTERN = /^export const (\w+)\s*=/;
// Generated helper functions are NOT exported (`function bnSkCircle(...)`);
// requiring `export` misclassified every helper as an 'other' segment and
// the merge emitted them after the features (live 2026-12-15).
const FUNCTION_PATTERN = /^(?:export )?function (\w+)\s*\(/;

/**
 * Split a source into top-level segments. A new segment starts at a
 * column-0 line only when the current segment's braces are balanced
 * (depth 0) — generated FeatureScript puts the opening `{` and closing
 * `});` of a defineFeature/function body at column 0, and splitting
 * there would shred one definition into unbalanced fragments. Trailing
 * blank lines within each segment are trimmed; all other text is
 * preserved byte-exact.
 */
function splitSourceSegments(source: string): SourceSegment[] {
    const linesBySegment: string[][] = [];
    let depth = 0;
    for (const line of source.split('\n')) {
        const isColumnZero = line.length > 0 && line[0] !== ' ' && line[0] !== '\t';
        // A column-0 line opens a new segment only at a statement boundary:
        // brace depth 0 AND the current segment's last non-blank line ends
        // a statement (`;`/`}`) or is a comment. The signature line of a
        // defineFeature ends in `)` at depth 0, so the following `{` line
        // must NOT split — the terminator check keeps the body attached.
        let boundary = false;
        // A lone `{` at column 0 opens a defineFeature body right after
        // its precondition block (whose closing `}` at depth 0 would
        // otherwise look like a statement boundary) — splitting there
        // shreds the feature into a bodiless stub plus an orphan body.
        // Live regression 2026-12-15: merged studios came out as stubs +
        // fragments and every insert failed "feature list becoming
        // invalid". Real generator output puts braces at column 0;
        // synthetic fixtures used indented braces and missed this.
        if (isColumnZero && depth === 0 && linesBySegment.length > 0 && line.trim() !== '{') {
            const current = linesBySegment[linesBySegment.length - 1];
            for (let i = current.length - 1; i >= 0; i--) {
                const trimmed = current[i].trim();
                if (trimmed === '') continue;
                boundary = trimmed.endsWith(';') || trimmed.endsWith('}') || trimmed.startsWith('//');
                break;
            }
            // An annotation block applies to the declaration that follows
            // it; never split between the annotation and its declaration
            // (the merge would orphan the annotation at file scope, a
            // parse error — live 2026-12-15).
            if (boundary && /^(export|function|const|enum|type)\s/.test(line)) {
                const firstSignificant = current.find((l) => l.trim() !== '');
                if (firstSignificant !== undefined && firstSignificant.trim().startsWith('annotation')) {
                    boundary = false;
                }
            }
        }
        if (boundary || linesBySegment.length === 0) {
            linesBySegment.push([line]);
        } else {
            linesBySegment[linesBySegment.length - 1].push(line);
        }
        for (const ch of line) {
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
        }
        if (depth < 0) depth = 0;
    }

    const segments: SourceSegment[] = [];
    for (const lines of linesBySegment) {
        while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
            lines.pop();
        }
        if (lines.length === 0) continue;
        const text = lines.join('\n');
        const firstLine = lines[0];
        if (IMPORT_SEGMENT_PATTERN.test(firstLine)) {
            segments.push({ kind: 'import', text });
            continue;
        }
        // A segment may lead with its annotation block (attached by the
        // splitter); classify by the declaration it contains, not only
        // the first line.
        const defineMatch = DEFINE_FEATURE_PATTERN.exec(firstLine) ?? /^export const (\w+)\s*=/m.exec(text);
        if (defineMatch != null && text.includes('defineFeature(')) {
            segments.push({ kind: 'defineFeature', name: defineMatch[1], text });
            continue;
        }
        const functionMatch = FUNCTION_PATTERN.exec(firstLine) ?? /^(?:export )?function (\w+)\s*\(/m.exec(text);
        if (functionMatch != null) {
            segments.push({ kind: 'function', name: functionMatch[1], text });
            continue;
        }
        segments.push({ kind: 'other', text });
    }
    return segments;
}

function hasUnbalancedBraces(segments: SourceSegment[]): boolean {
    for (const segment of segments) {
        let opens = 0;
        let closes = 0;
        for (const ch of segment.text) {
            if (ch === '{') opens++;
            else if (ch === '}') closes++;
        }
        if (opens !== closes) return true;
    }
    return false;
}

/**
 * Merge `incoming` (freshly generated) into `existing` (the studio's current
 * contents) so multiple generated features coexist in one Feature Studio.
 *
 * Returns null — caller falls back to overwrite — when either source has a
 * segment with unbalanced braces, or when `incoming` has no defineFeature
 * segment. Empty `existing` returns `incoming` unchanged.
 *
 * Emission order: imports (incoming first, then existing extras, deduped by
 * trimmed text), function segments (alphabetical by name, incoming wins),
 * defineFeature segments (alphabetical by exported const name, incoming
 * wins, existing-only preserved), then 'other' segments from existing
 * (exact-text deduped, original order) followed by new ones from incoming.
 * Segments are joined with a single blank line and exactly one trailing
 * newline. Idempotent: merge(merge(a, b), b) === merge(a, b).
 */
export function mergeFeatureStudioSources(existing: string, incoming: string): string | null {
    if (existing === '') return incoming;

    const existingSegments = splitSourceSegments(existing);
    const incomingSegments = splitSourceSegments(incoming);

    if (hasUnbalancedBraces(existingSegments) || hasUnbalancedBraces(incomingSegments)) {
        return null;
    }
    if (!incomingSegments.some((segment) => segment.kind === 'defineFeature')) {
        return null;
    }
    // Merge only engages when the studio already holds generated features.
    // A studio with no defineFeature is foreign/hand-written content —
    // grafting generated code into it (preserving its stray statements as
    // 'other' segments) would corrupt both sides; overwrite instead.
    if (!existingSegments.some((segment) => segment.kind === 'defineFeature')) {
        return null;
    }

    const importTexts: string[] = [];
    const seenImports = new Set<string>();
    for (const segment of [...incomingSegments, ...existingSegments]) {
        if (segment.kind !== 'import') continue;
        const key = segment.text.trim();
        if (seenImports.has(key)) continue;
        seenImports.add(key);
        importTexts.push(segment.text);
    }

    const byName = (kind: SegmentKind): string[] => {
        const byExistingName = new Map<string, string>();
        for (const segment of existingSegments) {
            if (segment.kind === kind && segment.name !== undefined) byExistingName.set(segment.name, segment.text);
        }
        for (const segment of incomingSegments) {
            if (segment.kind === kind && segment.name !== undefined) byExistingName.set(segment.name, segment.text);
        }
        return [...byExistingName.keys()]
            .sort()
            .map((name) => byExistingName.get(name) as string);
    };

    // The `FeatureScript <version>;` statement is module-level and legal
    // only once, as the FIRST statement of the file (comments may precede
    // it; an import before it makes the parser read the module version
    // as 0 — "Cannot import a module with FeatureScript version: 2960
    // from module with older version 0", live 2026-12-15). In generated
    // sources it rides in an 'other' segment (with the header comments);
    // emit exactly one copy (incoming wins) at the very top and strip it
    // from the 'other' segments. Emitting it mid-file is a parse error.
    const VERSION_LINE_PATTERN = /^FeatureScript [\d.]+;$/;
    let versionLine: string | undefined;
    const stripVersionLines = (text: string): string => {
        const kept: string[] = [];
        for (const l of text.split('\n')) {
            if (VERSION_LINE_PATTERN.test(l.trim())) {
                if (versionLine === undefined) versionLine = l.trim();
                continue;
            }
            kept.push(l);
        }
        return kept.join('\n').trim();
    };
    // Scan incoming first so its version wins.
    for (const segment of [...incomingSegments, ...existingSegments]) {
        if (segment.kind === 'other') stripVersionLines(segment.text);
    }
    const otherTexts: string[] = [];
    const seenOthers = new Set<string>();
    for (const segment of [...existingSegments, ...incomingSegments]) {
        if (segment.kind !== 'other') continue;
        const text = stripVersionLines(segment.text);
        if (text === '') continue;
        if (seenOthers.has(text)) continue;
        seenOthers.add(text);
        otherTexts.push(text);
    }

    const texts = [
        ...(versionLine !== undefined ? [versionLine] : []),
        ...importTexts,
        ...byName('function'),
        ...byName('defineFeature'),
        ...otherTexts,
    ];
    const merged = `${texts.join('\n\n')}\n`;

    // Safety net: never ship a structurally implausible merge — the
    // caller falls back to overwrite. Exactly one version statement,
    // and the file must not end on a dangling annotation.
    const versionCount = (merged.match(/^FeatureScript [\d.]+;$/gm) ?? []).length;
    if (versionCount > 1) return null;
    const lastSignificant = merged.trimEnd().split('\n').pop()?.trim() ?? '';
    if (lastSignificant.startsWith('annotation')) return null;
    return merged;
}

export interface FeatureStudioUploaderOptions {
    /** `OnshapeAPI.featureStudioApi`; `undefined` before `initAPIs()` has run. */
    api: FeatureStudioApiLike | undefined;
    getTarget: () => FeatureStudioTarget | undefined;
    /** Where user-facing messages go (today: `clientMessaging.showMessageBubble`). */
    notify: (message: string) => void;
    /** Must return true before a non-empty studio is overwritten. */
    confirm: (diffText: string, diff: LineDiff) => boolean | Promise<boolean>;
    /** Name used when a missing studio is created. */
    createStudioName?: string;
    /**
     * Resolve the CURRENT import target for a cross-document element
     * (`did/wvmid/eid`). Generated imports pin the workspace + microversion
     * known at graph-build time (e.g. from the committed spec cache), but a
     * WORKSPACE path only resolves inside its own document: from another
     * document the studio build fails with "Module not found for import"
     * (live-proven 2026-12-12). Cross-document imports must address a
     * released VERSION (`did/<versionId>/<eid>`), pinned to the element
     * microversion in that version. When provided, upload rewrites each
     * triple-path import to the resolver's target before comparing and
     * writing. Returning a bare string keeps the path and only refreshes
     * the microversion pin; null/throwing keeps the original import.
     */
    resolveImportVersion?: (
        did: string,
        wvmid: string,
        eid: string,
    ) => Promise<string | { wvmid?: string; microversion: string } | null>;
    /**
     * Merge the incoming source into the studio's existing contents instead
     * of overwriting (see `mergeFeatureStudioSources`). Defaults to true;
     * set false for the legacy overwrite behavior. Falls back to overwrite
     * when the merge returns null.
     */
    mergeWithExisting?: boolean;
}

export interface RefreshedImport {
    eid: string;
    from: string;
    to: string;
    /** Present when the path's workspace segment was rewritten (workspace -> version). */
    fromWvmid?: string;
    toWvmid?: string;
}

/**
 * Rewrite every cross-document triple-path import
 * (`import(path : "<did>/<wvmid>/<eid>", ...)`) to the resolver's current
 * target: the `version : "<microversion>"` pin always, and the path's
 * workspace segment when the resolver supplies a `wvmid` (a released
 * version id for cross-document resolution). Standard-library path imports
 * and targets the resolver cannot resolve are left byte-identical.
 */
export async function refreshImportVersions(
    source: string,
    resolve: (
        did: string,
        wvmid: string,
        eid: string,
    ) => Promise<string | { wvmid?: string; microversion: string } | null>,
): Promise<{ source: string; refreshed: RefreshedImport[] }> {
    const pattern = /import\(path : "([0-9a-f]{24})\/([0-9a-f]{24})\/([0-9a-f]{24})", version : "([0-9a-f]+)"\)/g;
    const matches = [...source.matchAll(pattern)];
    if (matches.length === 0) return { source, refreshed: [] };
    const currentByKey = new Map<string, { wvmid?: string; microversion: string } | null>();
    for (const m of matches) {
        const key = `${m[1]}/${m[2]}/${m[3]}`;
        if (!currentByKey.has(key)) {
            let current: { wvmid?: string; microversion: string } | null = null;
            try {
                const resolved = await resolve(m[1], m[2], m[3]);
                if (typeof resolved === 'string') {
                    current = resolved === '' ? null : { microversion: resolved };
                } else if (resolved != null && resolved.microversion !== '') {
                    current = resolved;
                }
            } catch {
                current = null;
            }
            currentByKey.set(key, current);
        }
    }
    const refreshed: RefreshedImport[] = [];
    const out = source.replace(pattern, (whole, did: string, wvmid: string, eid: string, pinned: string) => {
        const current = currentByKey.get(`${did}/${wvmid}/${eid}`);
        if (current == null) return whole;
        const nextWvmid = current.wvmid && current.wvmid !== '' ? current.wvmid : wvmid;
        if (current.microversion === pinned && nextWvmid === wvmid) return whole;
        refreshed.push({
            eid,
            from: pinned,
            to: current.microversion,
            ...(nextWvmid !== wvmid ? { fromWvmid: wvmid, toWvmid: nextWvmid } : {}),
        });
        return `import(path : "${did}/${nextWvmid}/${eid}", version : "${current.microversion}")`;
    });
    // Two imports that differed only by workspace segment can converge to
    // byte-identical lines after the rewrite; collapse exact duplicates
    // (keeping the first) so the uploaded studio never carries redundant
    // import lines.
    const seenImportLines = new Set<string>();
    const deduped = out
        .split('\n')
        .filter((line) => {
            const trimmed = line.trim();
            if (!/^(?:[A-Za-z_][\w]*::)?import\(path : /.test(trimmed)) return true;
            if (seenImportLines.has(trimmed)) return false;
            seenImportLines.add(trimmed);
            return true;
        })
        .join('\n');
    return { source: deduped, refreshed };
}

const DEFAULT_CREATE_NAME = 'Onshape Node Editor';

/**
 * The upload flow, with every side effect injected.
 *
 * Order matters: read → diff → confirm → write. The write is the only call that
 * changes Onshape, and it is never reached on a failed read, an invalid target,
 * an unchanged payload, or a refused confirmation.
 */
export class FeatureStudioUploader {
    private readonly options: FeatureStudioUploaderOptions;

    constructor(options: FeatureStudioUploaderOptions) {
        this.options = options;
    }

    public async upload(source: string | undefined): Promise<UploadOutcome> {
        if (typeof source !== 'string') {
            return this.fail(
                'generate',
                'Nothing to upload: the graph produced no FeatureScript (is an Output node connected?).',
            );
        }

        const targetResult: TargetParseResult = validateTarget(this.options.getTarget());
        if (targetResult.ok !== true) {
            return this.fail('target', `${targetResult.error} Set one with did, wvm, wvmid and eid.`);
        }
        let target = targetResult.target;

        const api = this.options.api;
        if (api == null) {
            return this.fail('api', 'Onshape API is not initialized; upload needs a signed-in session.');
        }

        // 0. Refresh cross-document import microversion pins to the live
        //    values: a pin captured earlier (spec cache) may no longer
        //    resolve after the defining element was edited, which fails
        //    the studio build. Best-effort per import (see options).
        let effectiveSource = source;
        if (this.options.resolveImportVersion) {
            try {
                const refreshed = await refreshImportVersions(source, this.options.resolveImportVersion);
                effectiveSource = refreshed.source;
                if (refreshed.refreshed.length > 0) {
                    this.options.notify(
                        `Refreshed ${refreshed.refreshed.length} import pin(s) to current version/microversion targets.`,
                    );
                }
            } catch {
                effectiveSource = source;
            }
        }

        // 1. Read what is there now. A 404 means "no studio at this eid": create one.
        let current: string;
        let created = false;
        try {
            const existing = await api.getFeatureStudioContents({
                did: target.did,
                wvm: target.wvm,
                wvmid: target.wvmid,
                eid: target.eid,
            });
            current = typeof existing?.contents === 'string' ? existing.contents : '';
        } catch (error) {
            if (statusOf(error) !== 404) {
                const description = await describeUpstreamFailure(error);
                this.options.notify(description.message);
                return {
                    status: 'failed',
                    stage: 'read',
                    message: description.message,
                    httpStatus: description.status,
                };
            }

            if (target.wvm !== 'w') {
                return this.fail(
                    'create',
                    `No Feature Studio at ${target.eid}, and createFeatureStudio needs a workspace (wvm is "${target.wvm}").`,
                );
            }

            try {
                const info = await api.createFeatureStudio({
                    did: target.did,
                    wid: target.wvmid,
                    bTModelElementParams: { name: this.options.createStudioName ?? DEFAULT_CREATE_NAME },
                });
                const eid = typeof info?.id === 'string' ? info.id : undefined;
                if (eid === undefined) {
                    return this.fail('create', 'createFeatureStudio returned no element id.');
                }
                target = { ...target, eid };
                created = true;
                current = '';
            } catch (createError) {
                const description = await describeUpstreamFailure(createError);
                this.options.notify(description.message);
                return {
                    status: 'failed',
                    stage: 'create',
                    message: description.message,
                    httpStatus: description.status,
                };
            }
        }

        // 2. Nothing to do if the studio already holds exactly this.
        if (current === effectiveSource) {
            const message = `Feature Studio ${target.eid} is already up to date; nothing was written.`;
            this.options.notify(message);
            return { status: 'unchanged', target, contents: effectiveSource };
        }

        // 2b. Merge into the existing contents when enabled (default) and the
        //     merge produces something other than the incoming source alone.
        //     A null merge (unbalanced braces / no defineFeature) falls back
        //     to the plain overwrite below.
        let writeSource = effectiveSource;
        let mergedKeptCount: number | undefined;
        let mergedTotalCount: number | undefined;
        if (current !== '' && this.options.mergeWithExisting !== false) {
            const merged = mergeFeatureStudioSources(current, effectiveSource);
            if (merged !== null && merged !== effectiveSource) {
                const existingNames = new Set(
                    splitSourceSegments(current)
                        .filter((segment) => segment.kind === 'defineFeature' && segment.name !== undefined)
                        .map((segment) => segment.name as string),
                );
                const incomingNames = new Set(
                    splitSourceSegments(effectiveSource)
                        .filter((segment) => segment.kind === 'defineFeature' && segment.name !== undefined)
                        .map((segment) => segment.name as string),
                );
                mergedKeptCount = [...existingNames].filter((name) => !incomingNames.has(name)).length;
                mergedTotalCount = new Set([...existingNames, ...incomingNames]).size;
                writeSource = merged;
            }
        }
        const isMerge = mergedTotalCount !== undefined;

        // 3. A non-empty studio is diffed and confirmed before being overwritten.
        //    When merging, the diff shows current -> merged, the true result.
        if (current !== '') {
            const diff = diffLines(current, writeSource);
            const accepted = await this.options.confirm(formatLineDiff(diff), diff);
            if (accepted !== true) {
                this.options.notify('Upload cancelled; the Feature Studio was not modified.');
                return { status: 'cancelled', target, diff };
            }
        }

        // 4. Write. `contents` is the generator's string (with any refreshed
        //    import pins), unmodified otherwise — or the merged source when merging.
        try {
            await api.updateFeatureStudioContents(buildUpdateContentsRequest(target, writeSource));
        } catch (error) {
            const description = await describeUpstreamFailure(error);
            this.options.notify(description.message);
            return {
                status: 'failed',
                stage: 'write',
                message: description.message,
                httpStatus: description.status,
            };
        }

        if (isMerge) {
            this.options.notify(
                `Merged into Feature Studio ${target.eid}: kept ${mergedKeptCount} existing feature definition(s), wrote ${mergedTotalCount} feature definition(s) total (${writeSource.length} bytes).`,
            );
        } else {
            const verb = created ? 'Created and wrote' : 'Wrote';
            this.options.notify(
                `${verb} ${writeSource.length} bytes to Feature Studio ${target.eid} (d/${target.did}/${target.wvm}/${target.wvmid}/e/${target.eid}).`,
            );
        }
        return { status: 'uploaded', target, contents: writeSource, created };
    }

    private fail(stage: UploadStage, message: string): UploadOutcome {
        this.options.notify(message);
        return { status: 'failed', stage, message };
    }
}
