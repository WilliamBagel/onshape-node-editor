/**
 * Blender-style wire-drag gestures (owner ask 2026-12-12): dragging a
 * socket link to empty canvas opens the create menu and auto-connects the
 * new node; dragging an output onto the Define Feature node parameterizes
 * that wire (creates a feature parameter of the output's type and, when
 * the output fed exactly one input, rewires that input to the parameter).
 *
 * This module holds the pure decisions; editorbase owns the pointer
 * plumbing and the graph mutations.
 */
import type { ValueType } from "../onshape-utils/valuetypes";

/** Structural view of an OnshapeSocket for compatibility probing. */
export interface SocketProbe {
  isCompatibleWith(socket: unknown): boolean;
}

/**
 * The feature-parameter kind for a value type, or undefined when the type
 * cannot be a FeatureScript parameter (Vector/Matrix/Transform/
 * CoordSystem/map/Id/Context/number/...). Enum keeps its concrete type
 * name so the precondition can declare `is <EnumName>`.
 */
export function parameterKindForValueType(
  valueType: ValueType | undefined,
): { valueType: string; enumName?: string } | undefined {
  switch (valueType?.name) {
    case "ValueWithUnits":
      return { valueType: "numberValueWithUnits" };
    case "boolean":
      return { valueType: "boolean" };
    case "string":
      return { valueType: "string" };
    case "Query":
      return { valueType: "Query" };
    case "Enum":
      return { valueType: "Enum", enumName: valueType.enumName };
    default:
      return undefined;
  }
}

/**
 * First compatible socket key among `candidates` for a wire dragged from
 * `fromSocket`. Non-context/id sockets win (a fresh node's `context`/`id`
 * inputs are plumbing, not the value the user dragged for); declaration
 * order breaks remaining ties so the choice is deterministic.
 */
export function firstCompatibleKey(
  candidates: Array<{ key: string; socket: SocketProbe }>,
  fromSocket: SocketProbe | undefined,
): string | undefined {
  if (fromSocket == null) return undefined;
  const rank = (key: string): number => (key === "context" || key === "id" ? 1 : 0);
  const ordered = candidates
    .map((candidate, index) => ({ ...candidate, index }))
    .sort((a, b) => rank(a.key) - rank(b.key) || a.index - b.index);
  for (const candidate of ordered) {
    if (fromSocket.isCompatibleWith(candidate.socket)) return candidate.key;
  }
  return undefined;
}

/** Surface a drag-gesture outcome in the app log (App.vue listens). */
export function notifyDragMessage(message: string, severity: "info" | "warning" | "error" = "warning"): void {
  window.dispatchEvent(
    new CustomEvent("onshape-node-editor:message", { detail: { message, severity } }),
  );
}
