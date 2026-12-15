import { describe, expect, it } from "vitest";
import { AutoInputNode, AUTO_INPUT_VALUE_KEY, AUTO_INPUT_OUTPUT_KEY } from "../nodes/autoinputnode";
import { parseValueType } from "../../onshape-utils/valuetypes";

// Wave 4a (nodelib P1-7a): a palette-placed Auto Input must be wireable
// socket-to-socket — the "value" input is what a typed output connects to
// so the editorbase pipe can bind the parameter from its type.
describe("AutoInputNode sockets", () => {
  it("exposes an untyped value input and the out output", () => {
    const node = new AutoInputNode();
    expect(Object.keys(node.inputs)).toContain(AUTO_INPUT_VALUE_KEY);
    expect(Object.keys(node.outputs)).toContain(AUTO_INPUT_OUTPUT_KEY);
    expect(node.isBound()).toBe(false);
  });

  it("fromJSON preserves the serialized id (unbound and bound)", () => {
    const base = { id: "c555555555555555", position: { x: 0, y: 0 }, size: { width: 220, height: 150 }, group: null };
    const unbound = AutoInputNode.fromJSON({ ...base, kind: "auto-input", boundParamKey: null, valueTypeName: null } as never);
    expect(unbound.id).toBe("c555555555555555");
    expect(unbound.isBound()).toBe(false);
    expect(unbound.toJSON()).toMatchObject({ id: "c555555555555555", boundParamKey: null });

    const bound = AutoInputNode.fromJSON({ ...base, kind: "auto-input", boundParamKey: "definition.depth", valueTypeName: "ValueWithUnits" } as never);
    expect(bound.id).toBe("c555555555555555");
    expect(bound.isBound()).toBe(true);
    expect(bound.getBoundValueType()).toEqual(parseValueType("ValueWithUnits"));
  });
});
