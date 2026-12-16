/**
 * Blender-parity bn* geometry statement nodes (Wave 2): bnJoinGeometry
 * (std opBoolean), bnDeleteGeometry (std opDeleteBodies), bnScaleElements
 * (Phase-0 helper over opTransform+scaleUniformly).
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import { UtilityStatementNode } from "../nodes/utilitystatementnode";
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

describe("bn* geometry catalog placement", () => {
    it.each(["bnJoinGeometry", "bnDeleteGeometry", "bnDeleteFaces", "bnScaleElements"])(
        "%s entry is nodeable and factory-creates a UtilityStatementNode",
        (name) => {
            const entry = defaultCatalog.entries.find((e) => e.name === name);
            expect(entry?.nodeable).toBe(true);
            expect(entry?.kind).toBe("statement");
            const node = createNodeFromCatalogEntry(entry!, cachedSpecResolver);
            expect(node).toBeInstanceOf(UtilityStatementNode);
        },
    );

    it("bnScaleElements carries its composed helper; the std-op statements do not", () => {
        const scale = createUtilityNode("bnScaleElements");
        expect(scale).toBeInstanceOf(UtilityStatementNode);
        const helpers = (scale as UtilityStatementNode).getFeatureScriptInfo({}).inlineHelpers ?? [];
        expect(helpers.map((h) => h.name)).toEqual(["bnScaleElements"]);
        expect(helpers[0].source).toContain("opTransform(context, id,");
        expect(helpers[0].source).toContain("scaleUniformly(definition.scale as number)");

        const join = createUtilityNode("bnJoinGeometry");
        expect(join).toBeInstanceOf(UtilityStatementNode);
        expect((join as UtilityStatementNode).getFeatureScriptInfo({}).inlineHelpers ?? []).toHaveLength(0);
        expect((join as UtilityStatementNode).getFeaturescript({})).toContain("opBoolean(context, id,");

        // bnDeleteFaces: helper translates healType -> capVoid/leaveOpen
        // (opDeleteFace's definition has no healType key, deleteFace.fs).
        const delFaces = createUtilityNode("bnDeleteFaces") as UtilityStatementNode;
        delFaces.setLiteral("deleteFaces", "qNothing()");
        delFaces.setLiteral("healType", "DeleteFaceType.CAP");
        delFaces.setLiteral("includeFillet", "true");
        const dfHelpers = delFaces.getFeatureScriptInfo({}).inlineHelpers ?? [];
        expect(dfHelpers.map((h) => h.name)).toEqual(["bnDeleteFaces"]);
        expect(dfHelpers[0].source).toContain('definition.healType == DeleteFaceType.CAP');
        expect(dfHelpers[0].source).toContain('definition.healType == DeleteFaceType.VOID');
        expect(dfHelpers[0].source).toContain("opDeleteFace(context, id, {");
        expect(dfHelpers[0].source).toContain('"capVoid" : definition.capVoid');
        expect(delFaces.getFeaturescript({})).toContain(
            'bnDeleteFaces(context, id, { "deleteFaces" : qNothing(), "healType" : DeleteFaceType.CAP, "includeFillet" : true });',
        );
    });
});

describe("bn* geometry codegen end-to-end", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });

    it("cube -> join -> scale -> delete emits std op calls + helper once", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Bn Geo Demo" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";

        const cubeEntry = defaultCatalog.entries.find((e) => e.name === "cube");
        const cube = createNodeFromCatalogEntry(cubeEntry!, cachedSpecResolver) as CustomFeatureNode;
        cube.id = "b222222222222222";
        const join = createUtilityNode("bnJoinGeometry") as UtilityStatementNode;
        join.id = "c333333333333333";
        const scale = createUtilityNode("bnScaleElements") as UtilityStatementNode;
        scale.id = "d444444444444444";
        const del = createUtilityNode("bnDeleteGeometry") as UtilityStatementNode;
        del.id = "e555555555555555";
        const end = new OutputFeatureNode();
        end.id = "f666666666666666";

        for (const n of [define, cube, join, scale, del, end]) await editor.addNode(n);
        await connect(editor, define, "context", cube, "context");
        await connect(editor, cube, "context", join, "context");
        await connect(editor, join, "context", scale, "context");
        await connect(editor, scale, "context", del, "context");
        await connect(editor, del, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toContain('"operationType" : BooleanOperationType.UNION');
        expect(source).toContain('"tools" : qNothing()');
        expect(source).toMatch(/opBoolean\(context, id \+ "n_[0-9a-f]+", \{/);
        expect(source).toContain('"entities" : qNothing()');
        expect(source).toMatch(/opDeleteBodies\(context\d*, id \+ "n_[0-9a-f]+", \{/);
        expect(source.match(/function bnScaleElements\(/g)).toHaveLength(1);
        expect(source).toMatch(/bnScaleElements\(context\d*, id \+ "n_[0-9a-f]+", \{/);
        expect(source).toContain("scaleUniformly(definition.scale as number)");
    });
});
