/**
 * Auto Input node (owner-requested 2026-12-13): grey stand-in that becomes a
 * feature parameter when a connection is dragged onto it. Covers binding,
 * socket retyping, loud refusal while unbound, and serialization round-trip.
 */
import { describe, expect, it } from "vitest";

import { AutoInputNode, AUTO_INPUT_OUTPUT_KEY } from "../autoinputnode";
import { OnshapeSocket } from "../../onshapesockets";

describe("AutoInputNode", () => {
    it("starts unbound and refuses codegen loudly", () => {
        const node = new AutoInputNode();
        expect(node.isBound()).toBe(false);
        expect(() => node.getFeaturescript({})).toThrow(/not bound to a feature parameter/);
        expect(() => node.getExpressionInfo({ variableMapping: {}, inputProducers: {} }))
            .toThrow(/not bound to a feature parameter/);
    });

    it("bind() names the parameter and retypes the output socket in place", () => {
        const node = new AutoInputNode();
        const socket = node.outputs[AUTO_INPUT_OUTPUT_KEY].socket as OnshapeSocket;
        node.bind("definition.length", socket.valueType);
        expect(node.getTitle()).toContain("definition.length");
        expect(node.getFeaturescript({})).toBe("definition.length");
        expect(node.getFeaturescript({ "definition.length": "length" })).toBe("length");
        const expr = node.getExpressionInfo({ variableMapping: {}, inputProducers: {} });
        expect(expr.expression).toBe("definition.length");
        expect(expr.inputs).toEqual({});
    });

    it("bound output socket is type-compatible with its parameter type only", () => {
        const node = new AutoInputNode();
        node.bind("definition.length", new OnshapeSocket("ValueWithUnits").valueType);
        const out = node.outputs[AUTO_INPUT_OUTPUT_KEY].socket as OnshapeSocket;
        expect(out.valueType.name).toBe("ValueWithUnits");
        expect(out.isCompatibleWith(new OnshapeSocket("ValueWithUnits"))).toBe(true);
        expect(out.isCompatibleWith(new OnshapeSocket("Transform"))).toBe(false);
    });

    it("serializeGraph accepts an auto-input node (schema kind registered)", async () => {
        const { NodeEditor } = await import("rete");
        const { serializeGraph } = await import("../../serialization/graph-serializer");
        const editor = new NodeEditor();
        const node = new AutoInputNode();
        node.bind("definition.length", new OnshapeSocket("ValueWithUnits").valueType);
        await editor.addNode(node);
        const graph = serializeGraph(editor);
        expect(graph.nodes.some((n) => n.kind === "auto-input")).toBe(true);
    });

    it("serialization round-trips bound state and value type", () => {
        const node = new AutoInputNode();
        node.bind("definition.mode", new OnshapeSocket("Query").valueType);
        const restored = AutoInputNode.fromJSON(JSON.parse(JSON.stringify(node.toJSON())));
        expect(restored.isBound()).toBe(true);
        expect(restored.getBoundParamKey()).toBe("definition.mode");
        expect(restored.getBoundValueType()?.name).toBe("Query");
        expect(restored.getFeaturescript({})).toBe("definition.mode");

        const unbound = AutoInputNode.fromJSON(JSON.parse(JSON.stringify(new AutoInputNode().toJSON())));
        expect(unbound.isBound()).toBe(false);
    });
});
