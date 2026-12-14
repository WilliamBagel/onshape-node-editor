/**
 * Golfball scaling probe (corpus #1): 3 cutter spheres at surface points,
 * placed by opTransform, unioned via curated qUnion(array) into
 * booleanBodies.tools. Pins the multi-dimple pattern; full Fibonacci
 * distribution remains unprobed (see plan).
 */
import { describe, expect, it } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import { ArrayLiteralNode } from "../nodes/arraynodes";
import type { OnshapeNode } from "../nodes/onshapenode";
import type { OnshapeSocket } from "../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { connectGraphNodes } from "../serialization/graph-serializer";
import type { ValueType } from "../../onshape-utils/valuetypes";

const socketType = (input: { socket: OnshapeSocket }) => input.socket.valueType.name;

async function connect(editor: NodeEditor<Schemes>, source: OnshapeNode, sourceOutput: string, target: OnshapeNode, targetInput: string): Promise<void> {
    const connection = new Connection(source, sourceOutput, socketType(source.outputs[sourceOutput]), target, targetInput, socketType(target.inputs[targetInput]), new StyleSettings());
    await editor.addConnection(connection);
    connectGraphNodes(editor, connection);
}

function entryNode(name: string): OnshapeNode {
    const e = defaultCatalog.entries.find((x) => x.name === name);
    if (!e) throw new Error(`no catalog entry ${name}`);
    return createNodeFromCatalogEntry(e, cachedSpecResolver) as OnshapeNode;
}

/** Fibonacci-sphere surface points (generator-side literals, corpus #1). */
function fibonacciSurface(count: number, radius: number): Array<[number, number, number]> {
    const golden = Math.PI * (3 - Math.sqrt(5));
    const out: Array<[number, number, number]> = [];
    for (let i = 0; i < count; i++) {
        const y = 1 - (i / Math.max(1, count - 1)) * 2;
        const r = Math.sqrt(Math.max(0, 1 - y * y));
        const theta = golden * i;
        out.push([
            Number((Math.cos(theta) * r * radius).toFixed(3)),
            Number((Math.sin(theta) * r * radius).toFixed(3)),
            Number((y * radius).toFixed(3)),
        ]);
    }
    return out;
}

const SURFACE = fibonacciSurface(12, 21.35);

describe("golfball multi-dimple graph", () => {
    it("12 Fibonacci cutters + qUnion tools codegens", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Golfball" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const ball = entryNode("sphere") as CustomFeatureNode;
        ball.id = "b222222222222222";
        ball.updateParameter("radius", { value: 21.35, units: "millimeter" });

        const cutters: CustomFeatureNode[] = [];
        const moves: OnshapeNode[] = [];
        const qCuts: OnshapeNode[] = [];
        const all: OnshapeNode[] = [define, ball];
        let prev: OnshapeNode = ball;
        SURFACE.forEach(([x, y, z], i) => {
            const cutter = entryNode("sphere") as CustomFeatureNode;
            cutter.id = `c${i}33333333333333`;
            cutter.updateParameter("radius", { value: 3, units: "millimeter" });
            const move = createUtilityNode("opTransform") as OnshapeNode;
            move.id = `d${i}44444444444444`;
            const ident = createUtilityNode("identityMatrix") as OnshapeNode;
            ident.id = `e${i}44444444444444`;
            const vec = entryNode("vector");
            vec.id = `e${i}55555555555555`;
            const setL = (vec as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral.bind(vec);
            setL("x", `${x} * millimeter`);
            setL("y", `${y} * millimeter`);
            setL("z", `${z} * millimeter`);
            const xform = entryNode("transform");
            xform.id = `f${i}66666666666666`;
            const qCut = createUtilityNode("qCreatedBy") as OnshapeNode;
            qCut.id = `1${i}81818181818181`;
            cutters.push(cutter); moves.push(move); qCuts.push(qCut);
            all.push(cutter, move, ident, vec, xform, qCut);
            void prev;
            prev = move;
        });

        const queryArray = new ArrayLiteralNode({ name: "Query" } as ValueType, SURFACE.length);
        queryArray.id = "a000000000000001";
        all.push(queryArray);

        const union = createUtilityNode("qUnion") as OnshapeNode | null;
        if (!union) throw new Error("qUnion not createable — curated override regressed");
        union.id = "a000000000000002";
        all.push(union);

        const qBall = createUtilityNode("qCreatedBy") as OnshapeNode;
        qBall.id = "1717171717171717";
        const bool = entryNode("booleanBodies") as CustomFeatureNode;
        bool.id = "1919191919191919";
        bool.updateParameter("operationType", "SUBTRACTION");
        const end = new OutputFeatureNode();
        end.id = "f777777777777777";
        all.push(qBall, bool, end);

        for (const n of all) await editor.addNode(n);

        await connect(editor, define, "context", ball, "context");
        let prevNode: OnshapeNode = ball;
        for (let i = 0; i < SURFACE.length; i++) {
            const cutter = cutters[i]; const move = moves[i];
            const ident = all.find((n) => n.id === `e${i}44444444444444`)!;
            const vec = all.find((n) => n.id === `e${i}55555555555555`)!;
            const xform = all.find((n) => n.id === `f${i}66666666666666`)!;
            const qCut = qCuts[i];
            await connect(editor, prevNode, "context", cutter, "context");
            await connect(editor, cutter, "context", move, "context");
            await connect(editor, cutter, "id", qCut, "featureId");
            await connect(editor, qCut, "return", move, "bodies");
            await connect(editor, ident, "return", xform, "linear");
            await connect(editor, vec, "return", xform, "translation");
            await connect(editor, xform, "return", move, "transform");
            await connect(editor, qCut, "return", queryArray, `e${i}`);
            prevNode = move;
        }
        await connect(editor, prevNode, "context", bool, "context");
        await connect(editor, bool, "context", end, "context");
        await connect(editor, ball, "id", qBall, "featureId");
        await connect(editor, queryArray, "return", union, "subqueries");
        await connect(editor, qBall, "return", bool, "targets");
        await connect(editor, union, "return", bool, "tools");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("qUnion(");
        expect(source.match(/opTransform\(context/g)).toHaveLength(SURFACE.length);
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');
    });
});
