
// Source - https://stackoverflow.com/a/2970667
// Posted by Christian C. Salvadó, modified by community. See post 'Timeline' for change history
// Retrieved 2026-06-05, License - CC BY-SA 4.0
export function camelize(str: string) {
    return str.replace(/(?:^\w|[A-Z]|\b\w)/g, function (word: string, index: number) {
        return index === 0 ? word.toLowerCase() : word.toUpperCase();
    }).replace(/\s+/g, '');
}

/**
 * Escape a string for interpolation inside a FeatureScript double-quoted
 * string literal. Unescaped quotes/newlines in user text (feature
 * titles, parameter names) otherwise break the emitted literal.
 */
export function escapeFsString(text: string): string {
    return text
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

/**
 * Reduce arbitrary user text to a valid FeatureScript identifier
 * fragment: drop every character outside `[A-Za-z0-9_$]`, fall back when
 * nothing remains, and prefix `f` when the result would start with a
 * digit. Deterministic — the same name always yields the same key.
 */
export function toFsIdentifier(text: string, fallback: string): string {
    const cleaned = text.replace(/[^A-Za-z0-9_$]/g, '');
    if (cleaned === '') return fallback;
    return /^[0-9]/.test(cleaned) ? `f${cleaned}` : cleaned;
}
