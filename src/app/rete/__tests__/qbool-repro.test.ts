/**
 * #104 regression: wired Query inputs (qCreatedBy -> booleanBodies
 * targets/tools) on a statement CustomFeatureNode must assemble into a
 * structurally valid feature (previously collapsed to header + orphan `});`).
 */
import { describe, expect, it } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import type { OnshapeNode } from "../nodes/onshapenode";
import type { OnshapeSocket } from "../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode } from "../catalog-node-factory";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";
import { generateFeatureStudioSource } from "../graph-codegen";
import { connectGraphNodes } from "../serialization/graph-serializer";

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

describe("#104 wired-query boolean subtract", () => {
    it("sphere + sphere + qCreatedBy targets/tools -> booleanBodies assembles", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Golf Probe" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";
        const ball = entryNode("sphere");
        ball.id = "b222222222222222";
        const cutter = entryNode("sphere");
        cutter.id = "c333333333333333";
        const bool = entryNode("booleanBodies");
        bool.id = "1919191919191919";
        const qBall = createUtilityNode("qCreatedBy") as OnshapeNode;
        qBall.id = "1717171717171717";
        const qCut = createUtilityNode("qCreatedBy") as OnshapeNode;
        qCut.id = "1818181818181818";
        const end = new OutputFeatureNode();
        end.id = "f777777777777777";

        for (const n of [define, ball, cutter, bool, qBall, qCut, end]) await editor.addNode(n);

        await connect(editor, define, "context", ball, "context");
        await connect(editor, ball, "context", cutter, "context");
        await connect(editor, cutter, "context", bool, "context");
        await connect(editor, bool, "context", end, "context");
        await connect(editor, ball, "id", qBall, "featureId");
        await connect(editor, cutter, "id", qCut, "featureId");
        await connect(editor, qBall, "return", bool, "targets");
        await connect(editor, qCut, "return", bool, "tools");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain("defineFeature(");
        expect(source).toContain("sphere(context,");
        expect(source).toContain("booleanBodies(context,");
        expect(source).toContain("qCreatedBy(id +");
    });
});
