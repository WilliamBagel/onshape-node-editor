/**
 * Loft probe (corpus #6): two circle sketches lofted via
 * sheetProfilesArray. Live-probe companion to spring-graph.test.ts.
 */
import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import type { OnshapeNode } from "../nodes/onshapenode";
import type { OnshapeSocket } from "../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { ArrayLiteralNode } from "../nodes/arraynodes";
import type { ValueType } from "../../onshape-utils/valuetypes";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { connectGraphNodes, serializeGraph } from "../serialization/graph-serializer";

const socketType = (input: { socket: OnshapeSocket }) => input.socket.valueType.name;
async function connect(editor: NodeEditor<Schemes>, source: OnshapeNode, sourceOutput: string, target: OnshapeNode, targetInput: string): Promise<void> {
    const connection = new Connection(source, sourceOutput, socketType(source.outputs[sourceOutput]), target, targetInput, socketType(target.inputs[targetInput]), new StyleSettings());
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}
function utility(id: string): OnshapeNode {
    const n = createUtilityNode(id);
    if (!n) throw new Error(`createUtilityNode(${id}) returned null`);
    return n as unknown as OnshapeNode;
}
function entryNode(name: string): OnshapeNode {
    const e = defaultCatalog.entries.find((x) => x.name === name);
    if (!e) throw new Error(`no catalog entry ${name}`);
    return createNodeFromCatalogEntry(e, cachedSpecResolver) as OnshapeNode;
}
function setLit(node: OnshapeNode, key: string, value: string): void {
    (node as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral(key, value);
}


describe("loft probe (corpus #6)", () => {
    it("two circle sketches loft", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Loft" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const plane = utility("plane"); plane.id = "a222222222222222";
        const origin = entryNode("vector"); origin.id = "a333333333333333";
        setLit(origin, "x", "0 * millimeter"); setLit(origin, "y", "0 * millimeter"); setLit(origin, "z", "0 * millimeter");
        const normal = entryNode("vector"); normal.id = "a444444444444444";
        setLit(normal, "x", "0 * millimeter"); setLit(normal, "y", "0 * millimeter"); setLit(normal, "z", "1 * millimeter");
        const newSketch = utility("bnNewSketch"); newSketch.id = "b555555555555555";
        const circle = utility("bnSkCircle"); circle.id = "c666666666666666";
        setLit(circle, "circleId", '"big"'); setLit(circle, "centerX", "0 * millimeter"); setLit(circle, "centerY", "0 * millimeter"); setLit(circle, "radius", "15 * millimeter");
        const solve = utility("bnSkSolve"); solve.id = "d777777777777777";
        const region = utility("bnSketchRegion"); region.id = "d888888888888888";

        const plane2 = utility("plane"); plane2.id = "a999999999999999";
        const origin2 = entryNode("vector"); origin2.id = "b111111111111111";
        setLit(origin2, "x", "0 * millimeter"); setLit(origin2, "y", "0 * millimeter"); setLit(origin2, "z", "10 * millimeter");
        const normal2 = entryNode("vector"); normal2.id = "b222222222222222";
        setLit(normal2, "x", "0 * millimeter"); setLit(normal2, "y", "0 * millimeter"); setLit(normal2, "z", "1 * millimeter");
        const newSketch2 = utility("bnNewSketch"); newSketch2.id = "b666666666666666";
        const circle2 = utility("bnSkCircle"); circle2.id = "c777777777777777";
        setLit(circle2, "circleId", '"small"'); setLit(circle2, "centerX", "0 * millimeter"); setLit(circle2, "centerY", "0 * millimeter"); setLit(circle2, "radius", "8 * millimeter");
        const solve2 = utility("bnSkSolve"); solve2.id = "d999999999999999";
        const region2 = utility("bnSketchRegion"); region2.id = "e000000000000000";

        const profiles = new ArrayLiteralNode({ name: "Query" } as ValueType, 2);
        profiles.id = "a000000000000001";

        const loft = entryNode("loft") as CustomFeatureNode; loft.id = "1212121212121212";
        loft.updateParameter("startMagnitude", { value: 10, units: "" });
        loft.updateParameter("endMagnitude", { value: 10, units: "" });
        loft.updateParameter("sectionCount", { value: 5, units: "" });
        loft.updateParameter("curveCount", { value: 10, units: "" });

        const end = new OutputFeatureNode(); end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, plane2, origin2, normal2, newSketch2, circle2, solve2, region2, profiles, loft, end]) {
            await editor.addNode(n);
        }
        await connect(editor, origin, "return", plane, "origin");
        await connect(editor, normal, "return", plane, "normal");
        await connect(editor, define, "context", newSketch, "context");
        await connect(editor, plane, "return", newSketch, "sketchPlane");
        await connect(editor, newSketch, "sketch", circle, "sketch");
        await connect(editor, circle, "return", solve, "sketch");
        await connect(editor, solve, "return", region, "sketch");
        await connect(editor, newSketch, "id", region, "featureId");
        await connect(editor, origin2, "return", plane2, "origin");
        await connect(editor, normal2, "return", plane2, "normal");
        await connect(editor, newSketch, "context", newSketch2, "context");
        await connect(editor, plane2, "return", newSketch2, "sketchPlane");
        await connect(editor, newSketch2, "sketch", circle2, "sketch");
        await connect(editor, circle2, "return", solve2, "sketch");
        await connect(editor, solve2, "return", region2, "sketch");
        await connect(editor, newSketch2, "id", region2, "featureId");
        await connect(editor, region, "return", profiles, "e0");
        await connect(editor, region2, "return", profiles, "e1");
        await connect(editor, newSketch2, "context", loft, "context");
        await connect(editor, profiles, "return", loft, "sheetProfilesArray");
        await connect(editor, loft, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        const seg = source.slice(source.indexOf("loft("), source.indexOf("loft(") + 900);
                expect(source).toContain("loft(context");
        expect(source).toContain("export const loftFeature");
        expect(source).not.toContain("export const loft =");
        // ParameterArray elements are member maps, never bare queries
        // (live-proven 2026-12-14: [v8, v10] failed insert).
        expect(source).toContain('"sheetProfilesArray": [{"sheetProfileEntities":');
        // Wave 2: non-driven members emit CONVERTED spec defaults
        // (start/endMagnitude default 1, unitless), never raw BTM objects.
        expect(source).toContain('"startMagnitude": 1');
        expect(source).toContain('"endMagnitude": 1');
        writeFileSync("/tmp/loft-v4.json", JSON.stringify(serializeGraph(editor)));
        writeFileSync("/tmp/loft-source.fs", source);
        console.log("WROTE /tmp/loft-v1.json");
    });
});
