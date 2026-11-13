/**
 * Colour keys for wires.
 *
 * A wire colours its two ends from strings captured when the connection was
 * created (rete gives the connection view no live reference to the nodes).
 * Older code stored the socket's *name* — `BTParameterSpecString-175` for
 * feature parameters, but `return` / `x` for math expressions, which
 * `StyleSettings` does not know, so math wires fell back to the context teal
 * while the socket dot (rendered from the same socket's `valueType`) turned
 * the correct colour.
 *
 * `connectionColorKey` (onshape-utils/valuetypes) resolves the value-type name
 * when the socket carries a meaningful type and falls back to whatever legacy
 * key the caller already had, so BT-spec aliases keep working for untyped
 * sockets.
 */
import { OnshapeNode } from './nodes/onshapenode';
import type { ValueType } from '../onshape-utils/valuetypes';
import { connectionColorKey } from '../onshape-utils/valuetypes';

/** Colour key for one wire end, resolved from the node's own (live) socket. */
export function wireEndColorKey(
    node: OnshapeNode,
    key: string,
    side: 'output' | 'input',
    legacyKey: string,
): string {
    const port = (side === 'output' ? node.outputs?.[key] : node.inputs?.[key]) as
        | { socket?: { valueType?: ValueType | null } }
        | undefined;
    return connectionColorKey(port?.socket?.valueType ?? null, legacyKey);
}
