/**
 * Wave 3b sketch v1: rectangle profile built with bnSk* helpers on a
 * captured newSketchOnPlane statement, solved, and extruded through
 * bnSketchRegion (qSketchRegion). Pins the emitted shape; whether an
 * exact-coordinate closed profile forms a region is a live-probe
 * question (see docs/blender-node-library-plan.md Wave 3b spike).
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

describe("sketch rectangle -> extrude (Wave 3b v1)", () => {
    it("captures, builds, solves, regions, extrudes", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "SketchBox" }, preconditions: [] } as never);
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

        const corners: Array<[number, number, number, number]> = [
            [0, 0, 10, 0],
            [10, 0, 10, 10],
            [10, 10, 0, 10],
            [0, 10, 0, 0],
        ];
        const lines: OnshapeNode[] = corners.map(([sx, sy, ex, ey], i) => {
            const line = utility("bnSkLineSegment");
            line.id = `c${i}66666666666666`;
            setLit(line, "lineId", `"line${i + 1}"`);
            setLit(line, "startX", `${sx} * millimeter`); setLit(line, "startY", `${sy} * millimeter`);
            setLit(line, "endX", `${ex} * millimeter`); setLit(line, "endY", `${ey} * millimeter`);
            return line;
        });

        const solve = utility("bnSkSolve");
        solve.id = "d777777777777777";
        const region = utility("bnSketchRegion");
        region.id = "d888888888888888";

        const extrude = entryNode("extrude") as CustomFeatureNode;
        extrude.id = "e999999999999999";
        extrude.updateParameter("depth", { value: 10, units: "millimeter" });

        const end = new OutputFeatureNode();
        end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, ...lines, solve, region, extrude, end]) {
            await editor.addNode(n);
        }

        await connect(editor, origin, "return", plane, "origin");
        await connect(editor, normal, "return", plane, "normal");
        await connect(editor, define, "context", newSketch, "context");
        await connect(editor, plane, "return", newSketch, "sketchPlane");

        let prev: OnshapeNode = newSketch;
        let prevKey = "sketch";
        for (const line of lines) {
            await connect(editor, prev, prevKey, line, "sketch");
            prev = line;
            prevKey = "return";
        }
        await connect(editor, prev, "return", solve, "sketch");
        await connect(editor, solve, "return", region, "sketch");
        await connect(editor, newSketch, "id", region, "featureId");
        await connect(editor, newSketch, "context", extrude, "context");
        await connect(editor, region, "return", extrude, "entities");
        await connect(editor, extrude, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;

        // Capture statement with deterministic sketch var.
        expect(source).toMatch(/var sketch_b555555555555555 = newSketchOnPlane\(context, id \+ "n_b555555555555555", \{ "sketchPlane" :/);
        expect(source).toContain("plane(v0, v1)");
        // Entity builders + solve emitted as hoisted bindings in chain order.
        expect(source.match(/bnSkLineSegment\(/g)).toHaveLength(5); // 1 helper def + 4 calls
        expect(source).toContain("bnSkSolve(");
        expect(source).toMatch(/bnSketchRegion\(v\d+, id \+ "n_b555555555555555"\)/);
        expect(source).toContain("return qSketchRegion(featureId);");
        expect(source).toContain("extrude(context");
        // Regression (live-proven 2026-12-13): context is a by-name
        // pass-through; an allocated rename (context0) is undeclared.
        expect(source).not.toMatch(/\bcontext\d+\b/);
        expect(source).toContain('"depth": 10 * millimeter');
        // Helpers emitted once; entity value shapes pinned.
        expect(source.match(/function bnSkLineSegment/g)).toHaveLength(1);
        expect(source).toContain('"start" : vector(');
    });

    // Wave 4b: the six new sketch builders chain like bnSkLineSegment and
    // emit their std calls + helper definitions exactly once.
    it("arc/ellipse/rectangle/polygon/polyline builders chain and emit", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "SketchBox" }, preconditions: [] } as never);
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

        const arc = utility("bnSkArc");
        arc.id = "c111111111111111";
        setLit(arc, "arcId", '"arc1"');
        const ellipse = utility("bnSkEllipse");
        ellipse.id = "c222222222222222";
        setLit(ellipse, "ellipseId", '"ellipse1"');
        const rect = utility("bnSkRectangle");
        rect.id = "c333333333333333";
        setLit(rect, "rectangleId", '"rect1"');
        const polygon = utility("bnSkRegularPolygon");
        polygon.id = "c444444444444444";
        setLit(polygon, "polygonId", '"polygon1"');
        const polyline = utility("bnSkPolyline");
        polyline.id = "c555555555555555";
        setLit(polyline, "polylineId", '"poly1"');
        const solve = utility("bnSkSolve");
        solve.id = "d777777777777777";
        const region = utility("bnSketchRegion");
        region.id = "d888888888888888";
        const end = new OutputFeatureNode();
        end.id = "f000000000000000";
        const extrude = entryNode("extrude") as CustomFeatureNode;
        extrude.id = "e999999999999999";
        extrude.updateParameter("depth", { value: 10, units: "millimeter" });

        for (const n of [define, plane, origin, normal, newSketch, arc, ellipse, rect, polygon, polyline, solve, region, extrude, end]) {
            await editor.addNode(n);
        }
        await connect(editor, origin, "return", plane, "origin");
        await connect(editor, normal, "return", plane, "normal");
        await connect(editor, define, "context", newSketch, "context");
        await connect(editor, plane, "return", newSketch, "sketchPlane");
        const chain: OnshapeNode[] = [arc, ellipse, rect, polygon, polyline];
        let prev: OnshapeNode = newSketch;
        let prevKey = "sketch";
        for (const node of chain) {
            await connect(editor, prev, prevKey, node, "sketch");
            prev = node;
            prevKey = "return";
        }
        await connect(editor, prev, "return", solve, "sketch");
        await connect(editor, solve, "return", region, "sketch");
        await connect(editor, newSketch, "id", region, "featureId");
        await connect(editor, newSketch, "context", extrude, "context");
        await connect(editor, region, "return", extrude, "entities");
        await connect(editor, extrude, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        for (const name of ["bnSkArc", "bnSkEllipse", "bnSkRectangle", "bnSkRegularPolygon", "bnSkPolyline"]) {
            expect(source.match(new RegExp(`function ${name}`, "g"))).toHaveLength(1);
            expect(source).toContain(`${name}(`);
        }
        expect(source).toContain("skArc(sketch, arcId,");
        expect(source).toContain("skEllipse(sketch, ellipseId,");
        expect(source).toContain("skRectangle(sketch, rectangleId,");
        expect(source).toContain("skRegularPolygon(sketch, polygonId,");
        expect(source).toContain("skPolyline(sketch, polylineId,");
        expect(source).toContain("bnSkSolve(");
    });

    it("pinned fixture deserializes, builds, and round-trips", async () => {
        const text = readFileSync("qa/fixtures/sketch-rectangle-graph.json", "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toMatch(/var sketch_\w+ = newSketchOnPlane\(context,/);
        expect(source).toContain("bnSkSolve(");
        expect(source).toContain("extrude(context");

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
