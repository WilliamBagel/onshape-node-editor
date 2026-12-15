import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4e (nodelib P1-1 continued): single-Query-arg ev* reads pinned from
// evaluate.fs preconditions.
describe("Wave 4e curated ev* nodes", () => {
  it("12 single-query ev* reads are nodeable and constructible", () => {
    for (const name of ["evAxis", "evCornerType", "evEdgeConvexity", "evFilletRadius", "evLine", "evPlane", "evPlanarEdge", "evVertexPoint", "evOwnerSketchPlane", "evFaceTangentPlane", "evSurfaceDefinition", "evCurveDefinition"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
