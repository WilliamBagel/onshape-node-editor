import { describe, expect, it } from "vitest";
import { AutoInputNode, AUTO_INPUT_VALUE_KEY, AUTO_INPUT_OUTPUT_KEY } from "../nodes/autoinputnode";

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
});
