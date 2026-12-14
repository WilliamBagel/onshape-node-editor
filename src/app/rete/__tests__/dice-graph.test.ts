/**
 * Dice / vent-plate interim prototype (example-graph corpus #3 interim):
 * cube blank with a 3x3 grid of subtractive cube cutters on the top face,
 * placed via opTransform and unioned through qUnion into booleanBodies.
 * This is the golfball pattern with cube primitives — the buildable path
 * while cylinder/box primitives and the sketch subsystem are absent
 * (see docs/blender-node-library-plan.md corpus probe notes).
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
import { ArrayLiteralNode } from "../nodes/arraynodes";
import type { OnshapeNode } from "../nodes/onshapenode";
import type { OnshapeSocket } from "../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { applyGraph, connectGraphNodes, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";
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

const hexId = (prefix: string, i: number) => `${prefix}${String(i).padStart(2, "0")}333333333333`;

/** 3x3 pip grid on the top face (z = half side) of a 30mm cube. */
const PIPS: Array<[number, number, number]> = [];
for (const x of [-10, 0, 10]) for (const y of [-10, 0, 10]) PIPS.push([x, y, 15]);

const FIXTURE_PATH = "qa/fixtures/dice-graph.json";

describe("dice (vent-plate interim) graph", () => {
    it("cube blank minus 9 grid cutters codegens", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({ annotation: { type: "Feature Type Name", value: "Dice" }, preconditions: [] } as never);
        define.id = "a111111111111111";
        const blank = entryNode("cube") as CustomFeatureNode;
        blank.id = "b222222222222222";
        blank.updateParameter("sideLength", { value: 30, units: "millimeter" });

        const all: OnshapeNode[] = [define, blank];
        const cutters: CustomFeatureNode[] = [];
        const moves: OnshapeNode[] = [];
        const qCuts: OnshapeNode[] = [];
        PIPS.forEach(([x, y, z], i) => {
            const cutter = entryNode("cube") as CustomFeatureNode;
            cutter.id = hexId("c", i);
            cutter.updateParameter("sideLength", { value: 4, units: "millimeter" });
            const move = createUtilityNode("opTransform") as OnshapeNode;
            move.id = hexId("d", i);
            const ident = createUtilityNode("identityMatrix") as OnshapeNode;
            ident.id = hexId("e", i);
            const vec = entryNode("vector");
            vec.id = hexId("f", i);
            const setL = (vec as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral.bind(vec);
            setL("x", `${x} * millimeter`);
            setL("y", `${y} * millimeter`);
            setL("z", `${z} * millimeter`);
            const xform = entryNode("transform");
            xform.id = hexId("9", i);
            const qCut = createUtilityNode("qCreatedBy") as OnshapeNode;
            qCut.id = hexId("1", i);
            cutters.push(cutter); moves.push(move); qCuts.push(qCut);
            all.push(cutter, move, ident, vec, xform, qCut);
        });

        const queryArray = new ArrayLiteralNode({ name: "Query" } as ValueType, PIPS.length);
        queryArray.id = "a000000000000001";
        const union = createUtilityNode("qUnion") as OnshapeNode;
        union.id = "a000000000000002";
        const qBlank = createUtilityNode("qCreatedBy") as OnshapeNode;
        qBlank.id = "1717171717171717";
        const bool = entryNode("booleanBodies") as CustomFeatureNode;
        bool.id = "1919191919191919";
        bool.updateParameter("operationType", "SUBTRACTION");
        const end = new OutputFeatureNode();
        end.id = "f777777777777777";
        all.push(queryArray, union, qBlank, bool, end);

        for (const n of all) await editor.addNode(n);

        await connect(editor, define, "context", blank, "context");
        let prev: OnshapeNode = blank;
        for (let i = 0; i < PIPS.length; i++) {
            const cutter = cutters[i]; const move = moves[i]; const qCut = qCuts[i];
            const ident = all.find((n) => n.id === hexId("e", i))!;
            const vec = all.find((n) => n.id === hexId("f", i))!;
            const xform = all.find((n) => n.id === hexId("9", i))!;
            await connect(editor, prev, "context", cutter, "context");
            await connect(editor, cutter, "context", move, "context");
            await connect(editor, cutter, "id", qCut, "featureId");
            await connect(editor, qCut, "return", move, "bodies");
            await connect(editor, ident, "return", xform, "linear");
            await connect(editor, vec, "return", xform, "translation");
            await connect(editor, xform, "return", move, "transform");
            await connect(editor, qCut, "return", queryArray, `e${i}`);
            prev = move;
        }
        await connect(editor, prev, "context", bool, "context");
        await connect(editor, bool, "context", end, "context");
        await connect(editor, blank, "id", qBlank, "featureId");
        await connect(editor, queryArray, "return", union, "subqueries");
        await connect(editor, qBlank, "return", bool, "targets");
        await connect(editor, union, "return", bool, "tools");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("30 * millimeter");
        expect(source).toContain("4 * millimeter");
        expect(source).toContain("15 * millimeter");
        expect(source.match(/opTransform\(context/g)).toHaveLength(PIPS.length);
        expect(source).toContain("qUnion(");
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');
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
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
