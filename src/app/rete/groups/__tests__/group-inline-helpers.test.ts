/**
 * Group codegen must carry its MEMBER nodes' inline bn* helpers into the
 * generated studio source — a group-only graph (cabinetgrp) calls
 * bnSkRectangle/bnSkSolve/bnSketchRegion from its helper function, and
 * those definitions live only in inlineHelpers on the member nodes.
 * Without this the studio source calls undefined helpers (live 2026-12-16:
 * minimal one-panel Cabinet variant kernel-ERRORed on insert while the
 * flat cabinet graph, which inlines the helpers, inserted fine).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import type { Schemes } from "../../types";
import { applyGraph, deserializeGraphText } from "../../serialization/graph-serializer";
import { cachedSpecResolver } from "../../../onshape/feature-spec-cache";
import { planGroupFunctions, buildGroupFunctionInfos } from "../group-function";
import { generateFeatureStudioSource } from "../../graph-codegen";

async function loadCabinetGrp() {
    const text = readFileSync("qa/fixtures/cabinetgrp-graph.json", "utf8");
    const result = deserializeGraphText(text, { resolveSpec: cachedSpecResolver });
    if (result.ok === false) throw new Error(result.error);
    const editor = new NodeEditor<Schemes>();
    const engine = new DataflowEngine<Schemes>();
    editor.use(engine);
    await applyGraph(editor, result.graph);
    return { editor, engine };
}

async function studioSource(): Promise<string> {
    const { editor, engine } = await loadCabinetGrp();
    const src = await generateFeatureStudioSource(editor, engine, { autoIds: true });
    if (src == null) throw new Error("no studio source");
    return src;
}

describe("group function inline helpers", () => {
    it("carries member bn* helper definitions into the generated group infos", async () => {
        const { editor } = await loadCabinetGrp();
        const plan = planGroupFunctions(editor);
        expect(plan.supported).toBe(true);
        const helperNames = buildGroupFunctionInfos(plan)
            .flatMap((info) => info.inlineHelpers ?? [])
            .map((helper) => helper.name);
        expect(helperNames).toContain("bnSkRectangle");
        expect(helperNames).toContain("bnSkSolve");
        expect(helperNames).toContain("bnSketchRegion");
    });

    it("the generated helper source defines the function body", async () => {
        const { editor } = await loadCabinetGrp();
        const plan = planGroupFunctions(editor);
        const rect = buildGroupFunctionInfos(plan)
            .flatMap((info) => info.inlineHelpers ?? [])
            .find((helper) => helper.name === "bnSkRectangle");
        expect(rect).toBeDefined();
        expect(rect!.source).toContain("function bnSkRectangle(");
    });

    it("the full generated studio source defines the helpers before the group function (insert path)", async () => {
        const src = await studioSource();
        expect(src).toContain("function bnSkRectangle(");
        expect(src).toContain("function bnSkSolve(");
        expect(src).toContain("function bnSketchRegion(");
        expect(src.indexOf("function bnSkRectangle(")).toBeLessThan(src.indexOf("function groupPanel("));
    });
});
