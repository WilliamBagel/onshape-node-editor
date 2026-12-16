/**
 * Loop groups L2 (docs/iteration-nodes-plan.md): count-bound loop
 * definitions compile to a helper function whose body is wrapped in a
 * `for` loop; carried sockets are mutable locals initialized from the
 * call arguments and returned after the loop; the `index` boundary input
 * feeds members from the loop variable; the bound is a trailing
 * `loopBound is number` parameter fed by the instance's `count` input.
 * Array bounds refuse loudly (L4).
 */
import { describe, expect, it } from "vitest";
import { createUtilityNode } from "../../catalog-node-factory";
import { MathExpressionNode } from "../../nodes/mathexpressionnode";
import { GroupNode } from "../../nodes/groupinstancenode";
import {
    bindGroupSocket,
    createAnyGroupSocket,
    createGroupDefinition,
    groupFunctionSignature,
    type GroupDefinition,
} from "../groupmodel";
import { buildGroupFunctionInfos } from "../group-function";

function buildLoopDefinition(): GroupDefinition {
    const definition = createGroupDefinition("loop-test", "LoopAcc");
    definition.loop = { boundType: "count", carried: ["total"] };
    const del = createUtilityNode("bnDeleteFaces");
    if (del == null) throw new Error("bnDeleteFaces utility missing");
    const math = new MathExpressionNode("total + index");
    definition.nodes = [del, math];
    definition.connections = [];

    const totalIn = createAnyGroupSocket(definition, "input", "total");
    bindGroupSocket(definition, totalIn.id, math.id, "total", "input");
    const indexIn = createAnyGroupSocket(definition, "input", "index");
    indexIn.id = "index"; // L2 convention: boundary input id "index" is the loop variable.
    bindGroupSocket(definition, "index", math.id, "index", "input");
    const targetsIn = createAnyGroupSocket(definition, "input", "targets");
    bindGroupSocket(definition, targetsIn.id, del.id, "deleteFaces", "input");
    const totalOut = createAnyGroupSocket(definition, "output", "total");
    bindGroupSocket(definition, totalOut.id, math.id, "return", "output");
    return definition;
}

function infosText(definition: GroupDefinition): string {
    const infos = buildGroupFunctionInfos({
        supported: true,
        unsupportedReason: null,
        definitions: [definition],
        names: new Map([[definition.id, "loopAcc"]]),
    });
    return infos.map((info) => info.line).join("\n");
}

describe("loop group codegen (L2)", () => {
    it("wraps the helper body in a count for-loop with carried locals", () => {
        const text = infosText(buildLoopDefinition());
        expect(text).toContain("function loopAcc(context is Context, id is Id, total, targets, loopBound is number) {");
        expect(text).toContain("var carried_total = total;");
        expect(text).toContain("for (var loopIndex = 0; loopIndex < loopBound; loopIndex += 1) {");
        // Members inside the loop read the carried local and the loop variable.
        expect(text).toMatch(/carried_total[^;\n]*loopIndex/);
        // Carried assignment at iteration end, return after the loop.
        expect(text).toMatch(/carried_total = v\d+;/);
        expect(text).toContain("return carried_total;");
        // The index boundary input is not a call parameter.
        expect(text).not.toContain("index is");
    });

    it("instance gains a count input and the signature ends with loopBound", () => {
        const definition = buildLoopDefinition();
        const instance = new GroupNode(definition);
        expect(Object.keys(instance.inputs)).toContain("count");
        expect(Object.keys(instance.inputs)).not.toContain("index");
        const signature = groupFunctionSignature(definition);
        const last = signature.params[signature.params.length - 1];
        expect(last.implicit).toBe("loopBound");
        expect(last.name).toBe("loopBound");
        expect(signature.params.some((param) => param.socket?.id === "index")).toBe(false);
    });

    it("carried socket without a boundary output refuses loudly", () => {
        const definition = buildLoopDefinition();
        definition.outputs = [];
        expect(() => infosText(definition)).toThrow(/has no boundary output/);
    });

    it("carried socket without a boundary input refuses loudly", () => {
        const definition = buildLoopDefinition();
        definition.inputs = definition.inputs.filter((socket) => socket.label !== "total");
        expect(() => infosText(definition)).toThrow(/has no boundary input/);
    });

    it("array loops iterate items with element feeds and no loopBound (L4)", () => {
        const definition = buildLoopDefinition();
        definition.loop = { boundType: "array", carried: ["total"] };
        // Math member reads total + element; element boundary socket feeds
        // from items[loopIndex]; items boundary input is a plain parameter.
        const math = definition.nodes.find((node) => node instanceof MathExpressionNode) as MathExpressionNode;
        math.setSource("total + element");
        const elementIn = createAnyGroupSocket(definition, "input", "element");
        elementIn.id = "element";
        bindGroupSocket(definition, "element", math.id, "element", "input");
        const itemsIn = createAnyGroupSocket(definition, "input", "items");
        itemsIn.id = "items";
        const signature = groupFunctionSignature(definition);
        expect(signature.params.some((param) => param.socket?.id === "items")).toBe(true);
        expect(signature.params.some((param) => param.implicit === "loopBound")).toBe(false);
        const text = infosText(definition);
        expect(text).toMatch(/loopIndex < size\(items\)/);
        expect(text).toContain("items[loopIndex]");
        expect(text).toContain("var carried_total = total;");
        expect(text).toContain("return carried_total;");
    });

    it("array loop without an items boundary input refuses loudly", () => {
        const definition = buildLoopDefinition();
        definition.loop = { boundType: "array", carried: ["total"] };
        expect(() => infosText(definition)).toThrow(/no "items" boundary input/);
    });

    it("ordinary definitions are unchanged (no loop syntax)", () => {
        const definition = buildLoopDefinition();
        definition.loop = undefined;
        const text = infosText(definition);
        expect(text).not.toContain("loopIndex");
        expect(text).not.toContain("carried_");
    });
});
