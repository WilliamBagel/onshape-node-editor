/**
 * Wave 4n: drawn sketch curves. bnSkFitSpline/bnSkBezier (and bnSkPolyline)
 * carry a SketchPoints pad control on their `points` port: draw points on
 * the node, get a vector-array literal; closed repeats the first point.
 */
import { describe, expect, it } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { FunctionNode, SKETCH_PAD_HALF_HEIGHT, SKETCH_PAD_HALF_WIDTH, clampSketchPadPoint, formatSketchPointsLiteral, parseSketchPointsLiteral } from "../nodes/functionnode";
import type { CustomFeatureNode } from "../nodes/customfeaturenode";
import type { OnshapeNode } from "../nodes/onshapenode";
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";

const socketType = (input: any) => input.socket.valueType.name;

async function connect(editor: NodeEditor<Schemes>, source: OnshapeNode, sourceOutput: string, target: OnshapeNode, targetInput: string): Promise<void> {
    const connection = new Connection(source, sourceOutput, socketType(source.outputs[sourceOutput]), target, targetInput, socketType(target.inputs[targetInput]), new StyleSettings());
    await editor.addConnection(connection);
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

function pointsControl(node: OnshapeNode): any {
    const input: any = (node as any).inputs["points"];
    expect(input, "points input").toBeTruthy();
    expect(input.control?.type).toBe("SketchPoints");
    return input.control;
}

describe("sketch pad (Wave 4n)", () => {
    it("clampSketchPadPoint bounds points to the pad viewBox (Front 3 polish)", () => {
        expect(SKETCH_PAD_HALF_WIDTH).toBe(35);
        expect(SKETCH_PAD_HALF_HEIGHT).toBe(26);
        expect(clampSketchPadPoint({ x: 120, y: -90 })).toEqual({ x: 35, y: -26 });
        expect(clampSketchPadPoint({ x: -120, y: 90 })).toEqual({ x: -35, y: 26 });
        expect(clampSketchPadPoint({ x: 3.5, y: -2 })).toEqual({ x: 3.5, y: -2 });
        expect(clampSketchPadPoint({ x: 35, y: 26 })).toEqual({ x: 35, y: 26 });
    });

    it("bnSkFitSpline/bnSkBezier/bnSkPolyline are nodeable with seeded SketchPoints pads", () => {
        for (const id of ["bnSkFitSpline", "bnSkBezier", "bnSkPolyline"]) {
            const node = utility(id) as unknown as FunctionNode;
            const control = pointsControl(node as unknown as OnshapeNode);
            const value = control.getCurrentValue();
            expect(Array.isArray(value.points), id).toBe(true);
            expect(value.points.length, id).toBeGreaterThanOrEqual(2);
            expect(control.getSpec().mode, id).toBe(id === "bnSkFitSpline" ? "fit" : id === "bnSkBezier" ? "bezier" : "polyline");
        }
    });

    it("pad value formats to a vector-array literal; closed repeats the first point", () => {
        expect(formatSketchPointsLiteral({ points: [{ x: -10, y: 0 }, { x: 0, y: 12 }, { x: 10, y: 0 }], closed: true }))
            .toBe("[vector(-10 * millimeter, 0 * millimeter), vector(0 * millimeter, 12 * millimeter), vector(10 * millimeter, 0 * millimeter), vector(-10 * millimeter, 0 * millimeter)]");
        expect(formatSketchPointsLiteral({ points: [{ x: 1, y: 2 }], closed: false }))
            .toBe("[vector(1 * millimeter, 2 * millimeter)]");
        expect(formatSketchPointsLiteral({ points: [], closed: false })).toBeUndefined();
    });

    it("literal parses back into pad points (closed detected from the repeated endpoint)", () => {
        expect(parseSketchPointsLiteral("[vector(1 * millimeter, 2 * millimeter), vector(3 * millimeter, 4 * millimeter), vector(1 * millimeter, 2 * millimeter)]"))
            .toEqual({ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], closed: true });
        expect(parseSketchPointsLiteral("[vector(0.5 * inch, 0 * millimeter)]"))
            .toEqual({ points: [{ x: 12.7, y: 0 }], closed: false });
        expect(parseSketchPointsLiteral("not-a-literal")).toBeUndefined();
    });

    it("setValue on the pad drives getLiteral; setLiteral syncs the pad; JSON round-trips", () => {
        const node = utility("bnSkFitSpline") as unknown as FunctionNode;
        setLit(node as unknown as OnshapeNode, "splineId", '"blob"');
        const control = pointsControl(node as unknown as OnshapeNode);
        control.setValue({ points: [{ x: -8, y: -6 }, { x: 9, y: 0 }, { x: -8, y: 6 }], closed: true });
        expect(node.getLiteral("points")).toBe("[vector(-8 * millimeter, -6 * millimeter), vector(9 * millimeter, 0 * millimeter), vector(-8 * millimeter, 6 * millimeter), vector(-8 * millimeter, -6 * millimeter)]");

        setLit(node as unknown as OnshapeNode, "points", "[vector(1 * millimeter, 2 * millimeter), vector(3 * millimeter, 4 * millimeter)]");
        expect(control.getCurrentValue()).toEqual({ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], closed: false });

        const restored = FunctionNode.fromJSON(node.toJSON(), (name) =>
            defaultCatalog.entries.find((e) => e.name === name));
        const restoredControl = pointsControl(restored as unknown as OnshapeNode);
        expect(restoredControl.getCurrentValue()).toEqual({ points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], closed: false });
        expect(restored.getLiteral("points")).toContain("vector(3 * millimeter, 4 * millimeter)");
    });

    it("closed drawn fit-spline profile builds and extrudes (source pins)", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "SplineBlob" }, preconditions: [] } as never);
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

        const spline = utility("bnSkFitSpline") as unknown as FunctionNode;
        spline.id = "c666666666666666";
        setLit(spline as unknown as OnshapeNode, "splineId", '"blob"');
        pointsControl(spline as unknown as OnshapeNode).setValue({
            points: [{ x: -10, y: 0 }, { x: 0, y: 12 }, { x: 10, y: 0 }, { x: 0, y: -12 }],
            closed: true,
        });
        const solve = utility("bnSkSolve");
        solve.id = "d777777777777777";
        const region = utility("bnSketchRegion");
        region.id = "d888888888888888";
        const extrude = entryNode("extrude") as CustomFeatureNode;
        extrude.id = "e999999999999999";
        extrude.updateParameter("depth", { value: 8, units: "millimeter" });
        const end = new OutputFeatureNode();
        end.id = "f000000000000000";

        for (const n of [define, plane, origin, normal, newSketch, spline, solve, region, extrude, end]) {
            await editor.addNode(n);
        }
        await connect(editor, origin, "return", plane, "origin");
        await connect(editor, normal, "return", plane, "normal");
        await connect(editor, define, "context", newSketch, "context");
        await connect(editor, plane, "return", newSketch, "sketchPlane");
        await connect(editor, newSketch, "sketch", spline, "sketch");
        await connect(editor, spline, "return", solve, "sketch");
        await connect(editor, solve, "return", region, "sketch");
        await connect(editor, newSketch, "id", region, "featureId");
        await connect(editor, newSketch, "context", extrude, "context");
        await connect(editor, region, "return", extrude, "entities");
        await connect(editor, extrude, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("skFitSpline(");
        expect(source.match(/function bnSkFitSpline/g)).toHaveLength(1);
        // Closed: first point repeated at the end of the emitted array.
        expect(source).toContain("[vector(-10 * millimeter, 0 * millimeter), vector(0 * millimeter, 12 * millimeter), vector(10 * millimeter, 0 * millimeter), vector(0 * millimeter, -12 * millimeter), vector(-10 * millimeter, 0 * millimeter)]");
        expect(source).toContain("bnSkSolve(");
        expect(source).toContain("extrude(context");
    });
});
