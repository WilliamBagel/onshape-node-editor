import { describe, expect, it } from "vitest";
import { FunctionNode } from "../nodes/functionnode";
import { createNodeFromCatalogEntry } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";

/**
 * "Magic number" literal editors (owner ask 2026-12-12): FunctionNode
 * quantity/number/vector3 inputs used to be bare sockets — the port
 * defaultLiteral was emitted when unconnected, but there was no way to
 * type a value on the node. These tests pin the typed literal controls:
 * they exist, seed from the port default, format back to FeatureScript
 * literals, and round-trip through serialization.
 */

function catalogFunctionNode(name: string): FunctionNode {
    const entry = defaultCatalog.entries.find((e) => e.name === name);
    if (!entry) throw new Error(`catalog entry ${name} missing`);
    const node = createNodeFromCatalogEntry(entry, cachedSpecResolver);
    if (node == null || !(node instanceof FunctionNode)) {
        throw new Error(`factory did not return a FunctionNode for ${name}`);
    }
    return node;
}

describe("magic-number literal controls on FunctionNode inputs", () => {
    it("vector() quantity inputs get ValueWithUnits controls seeded from defaults", () => {
        const node = catalogFunctionNode("vector");
        for (const axis of ["x", "y", "z"]) {
            const input = node.inputs[axis] as { control?: { type: string } } | undefined;
            expect(input?.control?.type).toBe("ValueWithUnits");
            expect(node.getLiteral(axis)).toContain("0 *");
        }
    });

    it("editing a quantity control changes the emitted literal (units normalized)", () => {
        const node = catalogFunctionNode("vector");
        const control = (node.inputs["x"] as any).control;
        control.setValue({ value: 5, units: "inch" });
        expect(node.getLiteral("x")).toBe("5 * inch");
        expect(node.getLiterals()["x"]).toBe("5 * inch");
    });

    it("transform() translation input gets a Vector3 control", () => {
        const node = catalogFunctionNode("transform");
        const input = node.inputs["translation"] as { control?: { type: string } } | undefined;
        expect(input?.control?.type).toBe("Vector");
        expect(node.getLiteral("translation")).toBe("vector(0 * millimeter, 0 * millimeter, 0 * millimeter)");
        (input as any).control.setValue({
            x: { value: 1, units: "millimeter" },
            y: { value: 2, units: "millimeter" },
            z: { value: 3, units: "millimeter" },
        });
        expect(node.getLiteral("translation")).toBe("vector(1 * millimeter, 2 * millimeter, 3 * millimeter)");
    });

    it("plain number inputs get a number control", () => {
        const node = catalogFunctionNode("identityMatrix");
        const input = node.inputs["size"] as { control?: { type: string } } | undefined;
        expect(input?.control?.type).toBe("number");
        expect(node.getLiteral("size")).toBe("3");
        (input as any).control.setValue(4);
        expect(node.getLiteral("size")).toBe("4");
    });

    it("setLiteral syncs the control value (serialization load path)", () => {
        const node = catalogFunctionNode("vector");
        node.setLiteral("x", "7 * mm");
        const control = (node.inputs["x"] as any).control;
        expect(control.getCurrentValue()).toEqual({ value: 7, units: "millimeter" });
        expect(node.getLiteral("x")).toBe("7 * millimeter");
    });

    it("literal edits round-trip through toJSON/fromJSON", () => {
        const node = catalogFunctionNode("vector");
        (node.inputs["y"] as any).control.setValue({ value: 9, units: "cm" });
        const restored = FunctionNode.fromJSON(
            node.toJSON(),
            (name) => defaultCatalog.entries.find((e) => e.name === name),
        );
        expect(restored.getLiteral("y")).toBe("9 * centimeter");
        expect((restored.inputs["y"] as any).control?.type).toBe("ValueWithUnits");
    });
});
