/**
 * Attribute an error message to the node(s) it names (pure; unit-tested):
 * quoted 16-hex node ids first, else a unique node title in title
 * position (`Title: ...` refusals, `(title "Title", id ...)` clauses).
 */
export function attributeErrorToNodes(
    message: string,
    nodes: ReadonlyArray<{ id: string; getTitle(): string }>,
): string[] {
    const byId = new Set(nodes.map((n) => n.id));
    const ids: string[] = [];
    for (const m of message.matchAll(/"([0-9a-f]{16})"/g)) {
        if (byId.has(m[1]) && !ids.includes(m[1])) ids.push(m[1]);
    }
    if (ids.length === 0) {
        for (const n of nodes) {
            const title = n.getTitle();
            if (title === "") continue;
            const unique = nodes.filter((x) => x.getTitle() === title).length === 1;
            if (unique && (message.startsWith(`${title}:`) || message.includes(`(title "${title}"`))) {
                ids.push(n.id);
                break;
            }
        }
    }
    return ids;
}

