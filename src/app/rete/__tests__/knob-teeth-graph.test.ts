/**
 * Knob with teeth (example-graph corpus #2): bored disc minus twelve
 * cube cutters placed around the rim via opTransform, unioned through
 * qUnion into booleanBodies SUBTRACTION with qCreatedBy(disc) targets —
 * the golfball pattern on a sketch-extruded blank.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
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
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { applyGraph, connectGraphNodes, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";
import { ArrayLiteralNode } from "../nodes/arraynodes";
import type { ValueType } from "../../onshape-utils/valuetypes";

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

const hexId = (prefix: string, i: number) => `${prefix}${String(i).padStart(2, "0")}333333333333`;

/** 12 rim points at r=15mm, mid-depth z=4mm (teeth notch centres). */
const TEETH: Array<[number, number, number]> = Array.from({ length: 12 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    return [Number((15 * Math.cos(a)).toFixed(3)), Number((15 * Math.sin(a)).toFixed(3)), 4];
});

const FIXTURE_PATH = "qa/fixtures/knob-graph.json";

describe("knob with teeth (corpus #2)", () => {
    it("bored disc minus 12 rim teeth codegens", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Knob" }, preconditions: [] } as never);
        define.id = "a111111111111111";

        const plane = utility("plane");
        plane.id = "a222222222222222";
        const origin = entryNode("vector");
        origin.id = "a333333333333333";
        setLit(origin, "x", "0 * millimeter"); setLit(origin, "y", "0 * millimeter"); setLit(origin, "z", "0 * millimeter");
        const normal = entryNode("vector");
        normal.id = "a444444444444444";
        setLit(normal, "x", "0 * millimeter"); setLit(normal, "y", "0 * millimeter"); setLit(normal, "z", "1 * millimeter");

        const newSketch = utility("bnNewSketch");
        newSketch.id = "b555555555555555";

        const circle = utility("bnSkCircle");
        circle.id = "c666666666666666";
        setLit(circle, "circleId", '"disc"');
        setLit(circle, "centerX", "0 * millimeter"); setLit(circle, "centerY", "0 * millimeter");
        setLit(circle, "radius", "15 * millimeter");

        const solve = utility("bnSkSolve");
        solve.id = "d777777777777777";
        const region = utility("bnSketchRegion");
        region.id = "d888888888888888";

        const extrude = entryNode("extrude") as CustomFeatureNode;
        extrude.id = "e999999999999999";
        extrude.updateParameter("depth", { value: 8, units: "millimeter" });

        const newSketch2 = utility("bnNewSketch");
        newSketch2.id = "b666666666666666";
        const boreCircle = utility("bnSkCircle");
        boreCircle.id = "c777777777777777";
        setLit(boreCircle, "circleId", '"bore"');
        setLit(boreCircle, "centerX", "0 * millimeter"); setLit(boreCircle, "centerY", "0 * millimeter");
        setLit(boreCircle, "radius", "4 * millimeter");
        const solve2 = utility("bnSkSolve");
        solve2.id = "d999999999999999";
        const region2 = utility("bnSketchRegion");
        region2.id = "d000000000000001";
        const bore = entryNode("extrude") as CustomFeatureNode;
        bore.id = "e111111111111111";
        bore.updateParameter("depth", { value: 8, units: "millimeter" });
        bore.updateParameter("operationType", "REMOVE");

        const cutters: CustomFeatureNode[] = [];
        const moves: OnshapeNode[] = [];
        const qCuts: OnshapeNode[] = [];
        const toothAll: OnshapeNode[][] = [];
        TEETH.forEach(([x, y, z], i) => {
            const cutter = entryNode("cube") as CustomFeatureNode;
            cutter.id = hexId("c", i);
            cutter.updateParameter("sideLength", { value: 3, units: "millimeter" });
            const move = utility("opTransform");
            move.id = hexId("d", i);
            const ident = utility("identityMatrix");
            ident.id = hexId("e", i);
            const vec = entryNode("vector");
            vec.id = hexId("f", i);
            setLit(vec, "x", `${x} * millimeter`);
            setLit(vec, "y", `${y} * millimeter`);
            setLit(vec, "z", `${z} * millimeter`);
            const xform = entryNode("transform");
            xform.id = hexId("9", i);
            const qCut = utility("qCreatedBy");
            qCut.id = hexId("1", i);
            cutters.push(cutter); moves.push(move); qCuts.push(qCut);
            toothAll.push([cutter, move, ident, vec, xform, qCut]);
        });
        const queryArray = new ArrayLiteralNode({ name: "Query" } as ValueType, TEETH.length);
        queryArray.id = "a000000000000001";
        const union = utility("qUnion");
        union.id = "a000000000000002";
        const qDisc = utility("qCreatedBy");
        qDisc.id = "1717171717171717";
        const bool = entryNode("booleanBodies") as CustomFeatureNode;
        bool.id = "1919191919191919";
        bool.updateParameter("operationType", "SUBTRACTION");

        const end = new OutputFeatureNode();
        end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, circle, solve, region, extrude, newSketch2, boreCircle, solve2, region2, bore, ...toothAll.flat(), queryArray, union, qDisc, bool, end]) {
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
        await connect(editor, newSketch, "context", extrude, "context");
        await connect(editor, region, "return", extrude, "entities");
        await connect(editor, extrude, "context", newSketch2, "context");
        await connect(editor, plane, "return", newSketch2, "sketchPlane");
        await connect(editor, newSketch2, "sketch", boreCircle, "sketch");
        await connect(editor, boreCircle, "return", solve2, "sketch");
        await connect(editor, solve2, "return", region2, "sketch");
        await connect(editor, newSketch2, "id", region2, "featureId");
        await connect(editor, newSketch2, "context", bore, "context");
        await connect(editor, region2, "return", bore, "entities");
        let prevTooth: OnshapeNode = bore;
        for (let i = 0; i < TEETH.length; i++) {
            const cutter = cutters[i]; const move = moves[i]; const qCut = qCuts[i];
            const ident = toothAll[i][2]; const vec = toothAll[i][3]; const xform = toothAll[i][4];
            await connect(editor, prevTooth, "context", cutter, "context");
            await connect(editor, cutter, "context", move, "context");
            await connect(editor, cutter, "id", qCut, "featureId");
            await connect(editor, qCut, "return", move, "bodies");
            await connect(editor, ident, "return", xform, "linear");
            await connect(editor, vec, "return", xform, "translation");
            await connect(editor, xform, "return", move, "transform");
            await connect(editor, qCut, "return", queryArray, `e${i}`);
            prevTooth = move;
        }
        await connect(editor, prevTooth, "context", bool, "context");
        // targets must be the body-CREATING feature (disc extrude);
        // the bore is a REMOVE that creates no body, so
        // qCreatedBy(bore) selects nothing (live-proven 2026-12-14:
        // full knob red until rewired to the disc extrude).
        await connect(editor, extrude, "id", qDisc, "featureId");
        await connect(editor, queryArray, "return", union, "subqueries");
        await connect(editor, qDisc, "return", bool, "targets");
        await connect(editor, union, "return", bool, "tools");
        await connect(editor, bool, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;

        expect(source).toMatch(/var sketch_b555555555555555 = newSketchOnPlane\(context,/);
        expect(source).toContain('bnSkCircle(sketch_b555555555555555, "disc", 0 * millimeter, 0 * millimeter, 15 * millimeter)');
        expect(source).toContain("bnSkSolve(");
        expect(source).toMatch(/bnSketchRegion\(v\d+, id \+ "n_b555555555555555"\)/);
        expect(source).toContain('"depth": 8 * millimeter');
        expect(source).toContain('bnSkCircle(sketch_b666666666666666, "bore", 0 * millimeter, 0 * millimeter, 4 * millimeter)');
        expect(source).toContain('"operationType": NewBodyOperationType.REMOVE');
        expect(source.match(/newSketchOnPlane\(context/g)).toHaveLength(2);
        expect(source).toContain("3 * millimeter");
        expect(source.match(/opTransform\(context/g)).toHaveLength(TEETH.length);
        expect(source).toContain("qUnion(");
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');
        expect(source).toMatch(/booleanBodies\(context\d*,/);
        expect(source.match(/function bnSkCircle/g)).toHaveLength(1);
        expect(source).toContain('"center" : vector(centerX, centerY), "radius" : radius');
    });

    it("pinned fixture deserializes, builds, and round-trips", async () => {
        const text = readFileSync(FIXTURE_PATH, "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("opTransform(context");

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
