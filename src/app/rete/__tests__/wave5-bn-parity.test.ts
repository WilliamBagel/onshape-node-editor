/**
 * Blender-parity wave (2026-12-15): bnTransformElements / bnRotateElements /
 * bnTranslateElements (statement helpers over std opTransform) and
 * bnBoundBox (value helper over std evBox3d). Std shapes pinned from
 * transform.fs:53,66, vector.fs:395, evaluate.fs:195 — see
 * docs/reviews/2026-12-15-blender-parity.md. Also pins the bnScaleElements
 * regression: opTransform's definition key is "bodies" (feature.fs
 * transformResultIfNecessary), not "entities".
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes, Connection } from "../types";
import { StyleSettings } from "../stylesettings";
import { DefineFeatureNode } from "../nodes/definefeaturenode";
import { OutputFeatureNode } from "../nodes/outputfeaturenode";
import { CustomFeatureNode } from "../nodes/customfeaturenode";
import { FunctionNode } from "../nodes/functionnode";
import { UtilityStatementNode } from "../nodes/utilitystatementnode";
import type { OnshapeNode } from "../nodes/onshapenode";
import type { OnshapeSocket } from "../onshapesockets";
import { createNodeFromCatalogEntry, createUtilityNode, nodeableEntries } from "../catalog-node-factory";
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

describe("parity bn* catalog placement", () => {
    it.each(["bnTransformElements", "bnRotateElements", "bnTranslateElements"])(
        "%s entry is nodeable and factory-creates a UtilityStatementNode",
        (name) => {
            const entry = defaultCatalog.entries.find((e) => e.name === name);
            expect(entry?.nodeable).toBe(true);
            expect(entry?.kind).toBe("statement");
            const node = createNodeFromCatalogEntry(entry!, cachedSpecResolver);
            expect(node).toBeInstanceOf(UtilityStatementNode);
        },
    );

    it("bnBoundBox entry is nodeable and factory-creates a FunctionNode", () => {
        const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === "bnBoundBox");
        expect(nodeable.length).toBeGreaterThan(0);
        expect(createNodeFromCatalogEntry(nodeable[0])).toBeInstanceOf(FunctionNode);
    });

    it.each(["bnConvexHull", "bnSortElements", "bnShuffleElements", "bnPointsToVertices", "bnMergeByDistance", "bnDistributePointsOnFaces"])(
        "%s is greyed out (not nodeable, blockedReason set, not constructible)",
        (name) => {
            const entry = defaultCatalog.entries.find((e) => e.name === name);
            expect(entry?.nodeable).toBe(false);
            expect(entry?.blockedReason).toContain("Deferred");
            expect(createNodeFromCatalogEntry(entry!)).toBeNull();
        },
    );
});

describe("parity bn* helper emission", () => {
    const helperSource = (utilityId: string): string => {
        const node = createUtilityNode(utilityId);
        const helpers = node instanceof FunctionNode
            ? node.getInlineHelpers()
            : ((node as UtilityStatementNode).getFeatureScriptInfo({}).inlineHelpers ?? []);
        expect(helpers.map((h: { name: string }) => h.name)).toEqual([utilityId]);
        return helpers[0].source;
    };

    it("bnTransformElements helper wraps opTransform with the bodies key", () => {
        const src = helperSource("bnTransformElements");
        expect(src).toContain('opTransform(context, id, { "bodies" : definition.entities, "transform" : definition.transform });');
    });

    it("bnRotateElements helper composes rotationMatrix3d + transform + opTransform", () => {
        const src = helperSource("bnRotateElements");
        expect(src).toContain("rotationMatrix3d(normalize(definition.axis as Vector), definition.angle as ValueWithUnits)");
        expect(src).toContain('opTransform(context, id, { "bodies" : definition.entities, "transform" : transform(');
    });

    it("bnTranslateElements helper composes transform(translation) + opTransform", () => {
        const src = helperSource("bnTranslateElements");
        expect(src).toContain('opTransform(context, id, { "bodies" : definition.entities, "transform" : transform(definition.translation as Vector) });');
    });

    it("bnBoundBox helper wraps evBox3d with the topology arg", () => {
        const src = helperSource("bnBoundBox");
        expect(src).toContain('return evBox3d(context, {"topology" : topology});');
    });

    it("bnScaleElements regression: helper passes bodies (not entities) to opTransform", () => {
        const src = helperSource("bnScaleElements");
        expect(src).toContain('"bodies" : definition.entities');
        expect(src).not.toContain('"entities" : definition.entities');
    });
});

describe("parity bn* codegen end-to-end", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });

    it("cube -> transform -> rotate -> translate emits each helper once with std calls", async () => {
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);

        const define = new DefineFeatureNode({
            annotation: { type: "Feature Type Name", value: "Bn Parity Demo" },
            preconditions: [],
        } as never);
        define.id = "a111111111111111";

        const cubeEntry = defaultCatalog.entries.find((e) => e.name === "cube");
        const cube = createNodeFromCatalogEntry(cubeEntry!, cachedSpecResolver) as CustomFeatureNode;
        cube.id = "b222222222222222";
        const xform = createUtilityNode("bnTransformElements") as UtilityStatementNode;
        xform.id = "c333333333333333";
        const rot = createUtilityNode("bnRotateElements") as UtilityStatementNode;
        rot.id = "d444444444444444";
        const mv = createUtilityNode("bnTranslateElements") as UtilityStatementNode;
        mv.id = "e555555555555555";
        const end = new OutputFeatureNode();
        end.id = "f666666666666666";

        for (const n of [define, cube, xform, rot, mv, end]) await editor.addNode(n);
        await connect(editor, define, "context", cube, "context");
        await connect(editor, cube, "context", xform, "context");
        await connect(editor, xform, "context", rot, "context");
        await connect(editor, rot, "context", mv, "context");
        await connect(editor, mv, "context", end, "context");

        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        for (const name of ["bnTransformElements", "bnRotateElements", "bnTranslateElements"]) {
            expect(source.match(new RegExp(`function ${name}\\(`, "g"))).toHaveLength(1);
            expect(source).toMatch(new RegExp(`${name}\\(context\\d*, id \\+ "n_[0-9a-f]+", \\{`));
        }
        expect(source).toContain("rotationMatrix3d(normalize(definition.axis as Vector), definition.angle as ValueWithUnits)");
        expect(source).toContain("transform(definition.translation as Vector)");
        expect(source).toContain('"bodies" : definition.entities');
        expect(source).toContain("identityTransform()");
    });
});
