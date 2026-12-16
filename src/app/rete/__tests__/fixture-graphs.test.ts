/**
 * Pinned fixture graphs (owner-requested 2026-12-13, alongside the original
 * testcubechamfer fixture): pattern / transform / math / enum graphs built
 * through the real catalog factory and serialized to qa/fixtures/*.json.
 * Each is verified on every test run: deserialize through the REAL load
 * path, build through codegen, round-trip serialize. A codegen regression
 * in any covered feature (patterning, opTransform + vector literals, math
 * expressions, Enum parameters) fails here by name.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import type { Schemes } from "../types";
import { generateFeatureStudioSource } from "../graph-codegen";
import { applyGraph, deserializeGraphText, serializeGraph } from "../serialization/graph-serializer";
import { cachedSpecResolver } from "../../onshape/feature-spec-cache";

const CASES: Array<{
    name: string;
    fixture: string;
    nodes: number;
    connections: number;
    fragments: string[];
    /** Frame labels pinned on the fixture (2026-12-15 framing pass); absent = no frames. */
    frames?: string[];
}> = [
    {
        name: "pattern-graph (cube -> qCreatedBy(BODY) -> linearPattern along first cube edge)",
        fixture: "qa/fixtures/pattern-graph.json",
        nodes: 7,
        connections: 8,
        fragments: [
            "isLength(definition.length, NONNEGATIVE_LENGTH_BOUNDS)",
            "linearPattern(",
            '"distance": 0.025 * meter',
            '"sideLength": 0.025 * meter',
            "EntityType.BODY",
            "EntityType.EDGE",
            "qNthElement(",
        ],
    },
    {
        name: "knobpat-graph (knob disc+bore+1 cube -> circularPattern x12 about disc edge axis -> SUBTRACTION boolean)",
        fixture: "qa/fixtures/knobpat-graph.json",
        nodes: 59,
        connections: 55,
        fragments: [
            "circularPattern(context,",
            "qNthElement(",
            "BooleanOperationType.SUBTRACTION",
            "cube(context,",
        ],
    },
    {
        name: "transform-graph (cube -> opTransform(transform(vector literals)))",
        fixture: "qa/fixtures/transform-graph.json",
        nodes: 7,
        connections: 8,
        fragments: [
            "opTransform(",
            "vector(5 * millimeter, 10 * millimeter, -2 * millimeter)",
            "transform(",
        ],
    },
    {
        name: "math-graph (definition.length -> math expression -> cube)",
        fixture: "qa/fixtures/math-graph.json",
        nodes: 4,
        connections: 4,
        fragments: ["definition.length", "5 * millimeter", "cube(context,"],
    },
    {
        name: "enum-graph (Enum parameter -> qCreatedBy.entityType -> chamfer)",
        fixture: "qa/fixtures/enum-graph.json",
        nodes: 5,
        connections: 7,
        fragments: ["definition.mode is EntityType"],
    },
    {
        name: "cabinet-graph (parametric carcass: 6 sketch-extrude panels -> boolean UNION)",
        fixture: "qa/fixtures/cabinet-graph.json",
        nodes: 65,
        frames: ["Panels (6)", "Union"],
        connections: 107,
        fragments: [
            "BooleanOperationType.UNION",
            "definition.width",
            "definition.thickness",
            "extrude(context,",
            "bnSkRectangle(",
        ],
    },
    {
        name: "golfballloop-graph (12 dimple cutters via ONE count-loop group, carried qUnion tools, per-iteration id suffix)",
        fixture: "qa/fixtures/golfballloop-graph.json",
        nodes: 8,
        connections: 12,
        fragments: [
            "for (var loopIndex = 0; loopIndex < loopBound; loopIndex += 1) {",
            "var carried_tools = tools;",
            'var loopIdSuffixes = ["", "n", "nn"',
            "BooleanOperationType.SUBTRACTION",
        ],
    },
    {
        name: "cabinetgrp-graph (cabinet carcass via Panel group-function: 6 instances -> UNION)",
        fixture: "qa/fixtures/cabinetgrp-graph.json",
        nodes: 39,
        connections: 71,
        fragments: [
            "function groupPanel(",
            "groupPanel(context,",
            "BooleanOperationType.UNION",
            "definition.width",
        ],
    },
    {
        name: "shelving-graph (2 sides + back + 2 shelves + top panels, UNION, parametric)",
        fixture: "qa/fixtures/shelving-graph.json",
        nodes: 64,
        connections: 107,
        fragments: [
            "export const shelving",
            "BooleanOperationType.UNION",
            "definition.width",
            "definition.height",
        ],
    },
    {
        name: "phonestand-graph (base + back wall + front lip panels, UNION, parametric)",
        fixture: "qa/fixtures/phonestand-graph.json",
        nodes: 33,
        connections: 52,
        fragments: [
            "export const phoneStand",
            "BooleanOperationType.UNION",
            "definition.lipHeight",
            "definition.width",
        ],
    },
    {
        name: "attrtest-graph (cube -> setAttribute on its faces, id-less std statement)",
        fixture: "qa/fixtures/attrtest-graph.json",
        nodes: 5,
        connections: 6,
        fragments: [
            "export const attrTest",
            'setAttribute(context, { "entities" :',
            '"testName"',
        ],
    },
    {
        name: "bndelface-graph (cube -> bnDeleteFaces(qNthElement(faces,0), CAP))",
        fixture: "qa/fixtures/bndelface-graph.json",
        nodes: 6,
        connections: 8,
        fragments: [
            "export const delFaceTest",
            "bnDeleteFaces(context,",
            "DeleteFaceType.CAP",
            "opDeleteFace(context, id, {",
        ],
    },
    {
        name: "bntransform-graph (cube -> bnTransformElements(qCreatedBy(BODY), identity))",
        fixture: "qa/fixtures/bntransform-graph.json",
        nodes: 5,
        connections: 7,
        fragments: [
            "export const bnTransformTest",
            "bnTransformElements(context,",
            "opTransform(context, id, {",
        ],
    },
    {
        name: "bnchain-graph (cube -> bnRotateElements -> bnTranslateElements -> bnScaleElements, all target qCreatedBy(cube))",
        fixture: "qa/fixtures/bnchain-graph.json",
        nodes: 9,
        connections: 15,
        fragments: [
            "export const bnChainTest",
            "bnRotateElements(context,",
            "bnTranslateElements(context,",
            "bnScaleElements(context,",
        ],
    },
    {
        name: "bntranslate-graph (cube -> bnTranslateElements(qCreatedBy(BODY)))",
        fixture: "qa/fixtures/bntranslate-graph.json",
        nodes: 5,
        connections: 7,
        fragments: [
            "export const bnTranslateTest",
            "bnTranslateElements(context,",
        ],
    },
    {
        name: "bnrotate-graph (cube -> bnRotateElements(qCreatedBy(BODY), Z, 90deg))",
        fixture: "qa/fixtures/bnrotate-graph.json",
        nodes: 5,
        connections: 7,
        fragments: [
            "export const bnRotateTest",
            "bnRotateElements(context,",
            "normalize(definition.axis as Vector)",
        ],
    },
    {
        name: "bnscale-graph (cube -> bnScaleElements(qCreatedBy(BODY)))",
        fixture: "qa/fixtures/bnscale-graph.json",
        nodes: 5,
        connections: 7,
        fragments: [
            "export const bnScaleTest",
            "bnScaleElements(context,",
            "scaleUniformly(definition.scale as number)",
        ],
    },
    {
        name: "bnjoin-graph (cube x2 -> bnJoinGeometry UNION tools=qCreatedBy(cube1))",
        fixture: "qa/fixtures/bnjoin-graph.json",
        nodes: 6,
        connections: 9,
        fragments: [
            "export const bnJoinTest",
            "opBoolean(context,",
            "BooleanOperationType.UNION",
        ],
    },
    {
        name: "bndel-graph (cube x2 -> bnDeleteGeometry entities=qCreatedBy(cube1))",
        fixture: "qa/fixtures/bndel-graph.json",
        nodes: 6,
        connections: 9,
        fragments: [
            "export const bnDeleteTest",
            "opDeleteBodies(context,",
        ],
    },
    {
        name: "present-graph (gift box: panel carcass + lid + ribbon straps, UNION)",
        fixture: "qa/fixtures/present-graph.json",
        nodes: 101,
        frames: ["Shell", "Lid + wrap", "Ribbon + bow", "Union"],
        connections: 165,
        fragments: [
            "BooleanOperationType.UNION",
            "definition.ribbonWidth",
            "extrude(context,",
        ],
    },
    {
        name: "loftspline-graph (loft between two pad-drawn closed fit-spline profiles)",
        fixture: "qa/fixtures/loftspline-graph.json",
        nodes: 18,
        connections: 21,
        fragments: ["loft(context,", "bnSkFitSpline("],
    },
    {
        name: "vase-graph (loft through three pad-drawn profiles: base/belly/neck)",
        fixture: "qa/fixtures/vase-graph.json",
        nodes: 25,
        connections: 30,
        fragments: ["loft(context,", "bnSkFitSpline("],
    },
    {
        name: "loftcircle-graph (loft between two circle profiles; factory loft defaults)",
        fixture: "qa/fixtures/loftcircle-graph.json",
        nodes: 18,
        connections: 21,
        fragments: ["loft(context,", "bnSkCircle("],
    },
    {
        name: "table-graph (parametric table: 4 legs + top slab -> UNION; const name tableFeature)",
        fixture: "qa/fixtures/table-graph.json",
        nodes: 56,
        frames: ["Top", "Legs (4)", "Union"],
        connections: 90,
        fragments: ["BooleanOperationType.UNION", "export const tableFeature", '"Feature Type Name" : "Table"'],
    },
];

function connectionTuples(graph: ReturnType<typeof serializeGraph>): string[] {
    return (graph.connections ?? []).map(
        (c) => `${c.source}:${c.sourceOutput}->${c.target}:${c.targetInput}`,
    ).sort();
}

describe("pinned fixture graphs", () => {
    beforeAll(() => {
        vi.spyOn(console, "log").mockImplementation(() => { });
        vi.spyOn(console, "warn").mockImplementation(() => { });
    });
    afterAll(() => { vi.restoreAllMocks(); });

    for (const c of CASES) {
        it(`${c.name} deserializes, builds, and round-trips`, async () => {
            const text = readFileSync(c.fixture, "utf8");
            const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
            if (result.ok === false) throw new Error(result.error);

            const editor = new NodeEditor<Schemes>();
            const engine = new DataflowEngine<Schemes>();
            editor.use(engine);
            await applyGraph(editor, result.graph);

            expect(editor.getNodes()).toHaveLength(c.nodes);
            expect(editor.getConnections()).toHaveLength(c.connections);

            const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
            for (const fragment of c.fragments) {
                expect(source).toContain(fragment);
            }
            expect(source).not.toMatch(/\blet\s+v\d+\s*=/);

            const roundTripped = serializeGraph(editor);
            expect(connectionTuples(roundTripped)).toEqual(
                connectionTuples(JSON.parse(text) as ReturnType<typeof serializeGraph>),
            );
            if (c.frames !== undefined) {
                expect((roundTripped.frames ?? []).map((f) => f.label)).toEqual(c.frames);
            }
        });
    }

    it("enum-graph feeds definition.mode into qCreatedBy (not a literal)", async () => {
        const text = readFileSync("qa/fixtures/enum-graph.json", "utf8");
        const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
        if (result.ok === false) throw new Error(result.error);
        const editor = new NodeEditor<Schemes>();
        const engine = new DataflowEngine<Schemes>();
        editor.use(engine);
        await applyGraph(editor, result.graph);
        const source = (await generateFeatureStudioSource(editor, engine, { autoIds: true })) as string;
        expect(source).toMatch(/qCreatedBy\(id \+ "n_[^"]+",\s*definition\.mode\)/);
        expect(source).toContain('"Default"');
    });
});
