import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, createUtilityNode, nodeableEntries, resolveUtilityStatement } from "../catalog-node-factory";
import { UtilityStatementNode } from "../nodes/utilitystatementnode";

// Attribute/variable family (owner 2026-12-15): setAttribute was missing
// from the palette (classified statement, definition-is-map, no id arg ->
// unnodeable). Std signatures pinned from attributes.fs/context.fs/query.fs.
describe("curated attribute/variable nodes", () => {
  it("setAttribute/setVariable/getAttribute/getAttributes/getAllAttributes/qHasAttributeWithValueMatching are nodeable and constructible", () => {
    for (const name of ["setAttribute", "setVariable", "getAttribute", "getAttributes", "getAllAttributes", "qHasAttributeWithValueMatching"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });

  it("setAttribute emits the id-less definition-map call", () => {
    const node = createUtilityNode("setAttribute");
    expect(node).toBeInstanceOf(UtilityStatementNode);
    const line = (node as UtilityStatementNode).getFeaturescript({ context: "context" });
    expect(line).toBe('setAttribute(context, { "entities" : qNothing(), "name" : "", "attribute" : {} });');
    // No id port on id-less statements.
    expect(Object.keys(node!.outputs)).not.toContain("id");
    expect(Object.keys(node!.inputs)).not.toContain("id");
  });

  it("setVariable emits the positional call", () => {
    const node = createUtilityNode("setVariable");
    expect(node).toBeInstanceOf(UtilityStatementNode);
    const line = (node as UtilityStatementNode).getFeaturescript({ context: "context" });
    expect(line).toBe('setVariable(context, "", {}, "");');
  });

  it("inline statement helpers never declare the nonexistent `returns nothing` type", () => {
    // Live-proven 2026-12-15: `returns nothing` is not a FeatureScript
    // type — one helper poisoned the whole studio compile (specs=[],
    // every feature red). Void FS functions take no returns clause.
    for (const id of ["bnDeleteFaces", "bnScaleElements", "bnTransformElements", "bnRotateElements", "bnTranslateElements"]) {
      const resolved = resolveUtilityStatement(id);
      expect(resolved, id).toBeDefined();
      const source = resolved!.def.helper?.source ?? "";
      expect(source.length, id).toBeGreaterThan(0);
      expect(source, id).not.toContain("returns nothing");
    }
  });

  it("getAttribute emits its (context, definition) template", () => {
    const node = createUtilityNode("getAttribute") as unknown as {
      getFeaturescript: (m: Record<string, string>) => string;
    };
    expect(node?.getFeaturescript({ context: "context", entity: "q1", name: '"x"' })).toBe(
      'getAttribute(context, {"entity" : q1, "name" : "x"})',
    );
  });
});
