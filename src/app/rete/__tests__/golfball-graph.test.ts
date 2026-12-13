/**
 * Golfball generator — one-dimple reduced prototype (example-graph corpus #1).
 *
 * Sphere blank minus one cutter sphere placed at the surface via
 * opTransform, subtracted through booleanBodies with wired
 * qCreatedBy targets/tools. Distribution of many dimples (Fibonacci
 * points vs patterned rings) is still unprobed — see
 * docs/blender-node-library-plan.md. This pins the single-dimple shape so
 * the pattern regressions (#104) cannot silently return.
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

function entryNode(name: string): OnshapeNode {
    const e = defaultCatalog.entries.find((x) => x.name === name);
    if (!e) throw new Error(`no catalog entry ${name}`);
    return createNodeFromCatalogEntry(e, cachedSpecResolver) as OnshapeNode;
}

describe("golfball one-dimple prototype", () => {
    it("sphere - transformed cutter sphere = dimpled ball (codegen)", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Golfball" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";

        const ball = entryNode("sphere") as CustomFeatureNode;
        ball.id = "b222222222222222";
        ball.updateParameter("radius", { value: 21.35, units: "millimeter" });

        const cutter = entryNode("sphere") as CustomFeatureNode;
        cutter.id = "c333333333333333";
        cutter.updateParameter("radius", { value: 3, units: "millimeter" });

        const move = createUtilityNode("opTransform") as OnshapeNode;
        move.id = "d444444444444444";

        const ident = createUtilityNode("identityMatrix") as OnshapeNode;
        ident.id = "e444444444444444";

        const vec = entryNode("vector");
        vec.id = "e555555555555555";
        // Cutter centre at x = R - depth + r with R=21.35, r=3, depth~=1.5mm
        // surface penetration is governed by overlap; centre on the surface
        // shell at R - 1.5 + ... use x=21.35mm so the cutter (r=3) bites a
        // shallow dimple centred on the +X surface point.
        (vec as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral("x", "21.35 * millimeter");
        (vec as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral("y", "0 * millimeter");
        (vec as unknown as { setLiteral: (k: string, v: string) => void }).setLiteral("z", "0 * millimeter");

        const xform = entryNode("transform");
        xform.id = "f666666666666666";

        const qBall = createUtilityNode("qCreatedBy") as OnshapeNode;
        qBall.id = "1717171717171717";
        const qCut = createUtilityNode("qCreatedBy") as OnshapeNode;
        qCut.id = "1818181818181818";

        const bool = entryNode("booleanBodies") as CustomFeatureNode;
        bool.id = "1919191919191919";
        bool.updateParameter("operationType", "SUBTRACTION");

        const end = new OutputFeatureNode();
        end.id = "f777777777777777";

        for (const n of [define, ball, cutter, move, ident, vec, xform, qBall, qCut, bool, end]) await editor.addNode(n);

        await connect(editor, define, "context", ball, "context");
        await connect(editor, ball, "context", cutter, "context");
        await connect(editor, cutter, "context", move, "context");
        await connect(editor, move, "context", bool, "context");
        await connect(editor, bool, "context", end, "context");
        await connect(editor, ball, "id", qBall, "featureId");
        await connect(editor, cutter, "id", qCut, "featureId");
        await connect(editor, qCut, "return", move, "bodies");
        await connect(editor, ident, "return", xform, "linear");
        await connect(editor, vec, "return", xform, "translation");
        await connect(editor, xform, "return", move, "transform");
        await connect(editor, qBall, "return", bool, "targets");
        await connect(editor, qCut, "return", bool, "tools");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("defineFeature(");
        expect(source).toContain("21.35 * millimeter");
        expect(source).toContain("3 * millimeter");
        expect(source).toContain("opTransform(context,");
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');
        expect(source).toMatch(/booleanBodies\(context\d*,/);
        expect(source).toContain("qCreatedBy(id +");
    });

    it("pinned fixture deserializes, builds, and round-trips", async () => {
        const text = readFileSync("qa/fixtures/golfball-graph.json", "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);

        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("21.35 * millimeter");
        expect(source).toContain('"operationType": BooleanOperationType.SUBTRACTION');
        expect(source).toMatch(/booleanBodies\(context\d*,/);

        const roundTrip = serializeGraph(editor);
        const tuples = (g: ReturnType<typeof serializeGraph>) =>
            (g.connections ?? []).map((c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`).sort();
        expect(tuples(roundTrip)).toEqual(tuples(JSON.parse(text) as ReturnType<typeof serializeGraph>));
    });
});
