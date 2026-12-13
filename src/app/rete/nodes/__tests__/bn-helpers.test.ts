/**
 * Blender-parity bn* scalar helpers (Wave 1 Phase 0, 2026-12-13): inline
 * helper emission (dedupe/conflict), catalog placement, and an end-to-end
 * codegen graph (bnPow -> bnPingPong -> math -> cube).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../../types";
import { StyleSettings } from "../../stylesettings";
import { DefineFeatureNode } from "../definefeaturenode";
import { OutputFeatureNode } from "../outputfeaturenode";
import { FunctionNode } from "../functionnode";
import { MathExpressionNode } from "../mathexpressionnode";
import { CustomFeatureNode } from "../customfeaturenode";
import type { OnshapeNode } from "../onshapenode";
import type { OnshapeSocket } from "../../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode } from "../../catalog-node-factory";
import { defaultCatalog } from "../../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../../onshape/feature-spec-cache";
import { FeatureStudioGenerator } from "../../../onshape-utils/featurestudiogenerator";
import { generateFeatureStudioSource } from "../../graph-codegen";
import { connectGraphNodes } from "../../serialization/graph-serializer";
import { parseValueType } from "../../../onshape-utils/valuetypes";

const socketType = (input: { socket: OnshapeSocket }) => input.socket.valueType.name;

async function connect(
    editor: NodeEditor<Schemes>,
    source: OnshapeNode,
    sourceOutput: string,
    target: OnshapeNode,
    targetInput: string,
): Promise<void> {
    const connection = new Connection(
        source,
        sourceOutput,
        socketType(source.outputs[sourceOutput]),
        target,
        targetInput,
        socketType(target.inputs[targetInput]),
        new StyleSettings(),
    );
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}

function utility(id: string): FunctionNode {
    const node = createUtilityNode(id);
    if (!(node instanceof FunctionNode)) throw new Error(`expected utility "${id}" to be a FunctionNode`);
    return node;
}

describe("bn* inline helpers (generator)", () => {
    it("emits each helper once after the imports, sorted by name", () => {
        const gen = new FeatureStudioGenerator();
        const src = gen.generateFeatureStudioCode([
            { line: "feature body", inlineHelpers: [{ name: "bnB", source: "function bnB() returns number { return 1; }" }] },
            { line: "second", inlineHelpers: [
                { name: "bnB", source: "function bnB() returns number { return 1; }" },
                { name: "bnA", source: "function bnA() returns number { return 2; }" },
            ] },
        ]);
        expect(src.match(/function bnB\(/g)).toHaveLength(1);
        expect(src.indexOf("function bnA")).toBeLessThan(src.indexOf("function bnB"));
        expect(src.indexOf("function bnA")).toBeGreaterThan(src.indexOf("import("));
        expect(src.indexOf("function bnA")).toBeLessThan(src.indexOf("feature body"));
    });

    it("refuses the same helper name with two different bodies", () => {
        const gen = new FeatureStudioGenerator();
        expect(() => gen.generateFeatureStudioCode([
            { line: "a", inlineHelpers: [{ name: "bnX", source: "function bnX() returns number { return 1; }" }] },
            { line: "b", inlineHelpers: [{ name: "bnX", source: "function bnX() returns number { return 9; }" }] },
        ])).toThrow(/inline helper "bnX" is requested with two different bodies/);
    });
});

describe("bn* catalog placement", () => {
    it("bnPow entry is nodeable and factory-creates a FunctionNode carrying its helper", () => {
        const entry = defaultCatalog.entries.find((e) => e.name === "bnPow");
        expect(entry?.nodeable).toBe(true);
        const node = createNodeFromCatalogEntry(entry!, cachedSpecResolver);
        expect(node).toBeInstanceOf(FunctionNode);
        const info = (node as FunctionNode).getFeatureScriptInfo({});
        expect(info.inlineHelpers).toHaveLength(1);
        expect(info.inlineHelpers![0].name).toBe("bnPow");
        expect(info.inlineHelpers![0].source).toContain("exp(exponent * log(base))");
    });

    it("bnPingPong expands its bnFract dependency transitively", () => {
        const node = utility("bnPingPong");
        const names = node.getFeatureScriptInfo({}).inlineHelpers!.map((h) => h.name).sort();
        expect(names).toEqual(["bnFract", "bnPingPong"]);
    });
});

describe("bn* codegen end-to-end", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });

    it("bnPow -> bnPingPong -> math -> cube emits each helper exactly once", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Bn Demo" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";
        const lengthKey = define.addParameter("length", "numberValueWithUnits");
        expect(lengthKey).toBe("definition.length");

        const pow = utility("bnPow");
        pow.id = "b222222222222222";
        const pingpong = utility("bnPingPong");
        pingpong.id = "c333333333333333";
        const math = new MathExpressionNode("v * 1 * millimeter");
        math.id = "d444444444444444";
        math.setBinding("v", parseValueType("number"));

        const cubeEntry = defaultCatalog.entries.find((e) => e.name === "cube");
        const cube = createNodeFromCatalogEntry(cubeEntry!, cachedSpecResolver) as CustomFeatureNode;
        cube.id = "e555555555555555";
        const end = new OutputFeatureNode();
        end.id = "f666666666666666";

        for (const n of [define, pow, pingpong, math, cube, end]) await editor.addNode(n);
        await connect(editor, define, "context", cube, "context");
        await connect(editor, pow, "return", pingpong, "x");
        await connect(editor, pingpong, "return", math, "v");
        await connect(editor, math, "return", cube, "sideLength");
        await connect(editor, cube, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source.match(/function bnPow\(/g)).toHaveLength(1);
        expect(source.match(/function bnFract\(/g)).toHaveLength(1);
        expect(source.match(/function bnPingPong\(/g)).toHaveLength(1);
        expect(source).toContain("bnPow(");
        expect(source).toContain("bnPingPong(");
        expect(source).toContain("// Blender parity helpers (generated inline, Phase 0)");
    });
});

describe("bn* vector helpers", () => {
    it("bnLerpVector is palette-placeable with a template and no helper", () => {
        const entry = defaultCatalog.entries.find((e) => e.name === "bnLerpVector");
        expect(entry?.nodeable).toBe(true);
        const node = createNodeFromCatalogEntry(entry!, cachedSpecResolver);
        expect(node).toBeInstanceOf(FunctionNode);
        expect((node as FunctionNode).getFeatureScriptInfo({}).inlineHelpers ?? []).toHaveLength(0);
    });

    it("vector -> reflect -> rotate -> lerp -> length -> math -> cube emits helpers once", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Bn Vec Demo" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";
        define.addParameter("length", "numberValueWithUnits");

        const v1 = utility("vector");
        v1.id = "b222222222222222";
        const normal = utility("vector");
        normal.id = "c333333333333333";
        const reflect = utility("bnVectorReflect");
        reflect.id = "d444444444444444";
        const rotate = utility("bnRotateVector");
        rotate.id = "e555555555555555";
        const lerp = utility("bnLerpVector");
        lerp.id = "f666666666666666";
        const length = utility("bnVectorLength");
        length.id = "a777777777777777";
        const math = new MathExpressionNode("v * 1 * millimeter");
        math.id = "b888888888888888";
        math.setBinding("v", parseValueType("number"));

        const cubeEntry = defaultCatalog.entries.find((e) => e.name === "cube");
        const cube = createNodeFromCatalogEntry(cubeEntry!, cachedSpecResolver) as CustomFeatureNode;
        cube.id = "c999999999999999";
        const end = new OutputFeatureNode();
        end.id = "d101010101010101";

        for (const n of [define, v1, normal, reflect, rotate, lerp, length, math, cube, end]) await editor.addNode(n);
        await connect(editor, define, "context", cube, "context");
        await connect(editor, define, "definition.length", v1, "x");
        await connect(editor, v1, "return", reflect, "v");
        await connect(editor, normal, "return", reflect, "n");
        await connect(editor, reflect, "return", rotate, "v");
        await connect(editor, normal, "return", rotate, "axis");
        await connect(editor, rotate, "return", lerp, "a");
        await connect(editor, v1, "return", lerp, "b");
        await connect(editor, lerp, "return", length, "v");
        await connect(editor, length, "return", math, "v");
        await connect(editor, math, "return", cube, "sideLength");
        await connect(editor, cube, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source.match(/function bnVectorReflect\(/g)).toHaveLength(1);
        expect(source.match(/function bnRotateVector\(/g)).toHaveLength(1);
        expect(source.match(/function bnVectorLength\(/g)).toHaveLength(1);
        expect(source).toContain("bnVectorReflect(");
        expect(source).toContain("bnRotateVector(");
        expect(source).toContain("bnVectorLength(");
        expect(source).not.toContain("bnLerpVector(");
    });
});

describe("bn* transform helpers", () => {
    it("transform point/direction over the std Transform*Vector operator", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Bn Transform Demo" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";
        define.addParameter("length", "numberValueWithUnits");

        const v1 = utility("vector");
        v1.id = "b222222222222222";
        const xf = utility("transform");
        xf.id = "c333333333333333";
        const point = utility("bnTransformPoint");
        point.id = "d444444444444444";
        const direction = utility("bnTransformDirection");
        direction.id = "e555555555555555";
        const length = utility("bnVectorLength");
        length.id = "f666666666666666";
        const math = new MathExpressionNode("v * 1 * millimeter");
        math.id = "a777777777777777";
        math.setBinding("v", parseValueType("number"));

        const cubeEntry = defaultCatalog.entries.find((e) => e.name === "cube");
        const cube = createNodeFromCatalogEntry(cubeEntry!, cachedSpecResolver) as CustomFeatureNode;
        cube.id = "b888888888888888";
        const end = new OutputFeatureNode();
        end.id = "c999999999999999";

        for (const n of [define, v1, xf, point, direction, length, math, cube, end]) await editor.addNode(n);
        await connect(editor, define, "context", cube, "context");
        await connect(editor, define, "definition.length", v1, "x");
        await connect(editor, v1, "return", point, "point");
        await connect(editor, xf, "return", point, "transform");
        await connect(editor, point, "return", direction, "direction");
        await connect(editor, xf, "return", direction, "transform");
        await connect(editor, direction, "return", length, "v");
        await connect(editor, length, "return", math, "v");
        await connect(editor, math, "return", cube, "sideLength");
        await connect(editor, cube, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).not.toContain("bnTransformPoint(");
        expect(source.match(/function bnTransformDirection\(/g)).toHaveLength(1);
        expect(source).toContain("bnTransformDirection(");
        expect(source).toContain("t.linear * direction");
        expect(source.match(/function bnVectorLength\(/g)).toHaveLength(1);
    });
});

describe("bnAxisAngleToTransform", () => {
    it("is palette-placeable, template-only, and emits the std composition", async () => {
        const entry = defaultCatalog.entries.find((e) => e.name === "bnAxisAngleToTransform");
        expect(entry?.nodeable).toBe(true);
        const node = createNodeFromCatalogEntry(entry!, cachedSpecResolver) as FunctionNode;
        expect(node).toBeInstanceOf(FunctionNode);
        expect(node.getFeatureScriptInfo({}).inlineHelpers ?? []).toHaveLength(0);
        expect(node.getFeaturescript({})).toContain("transform(rotationMatrix3d(");
    });
});
