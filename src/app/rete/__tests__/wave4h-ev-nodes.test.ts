import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4h: last simple-shape ev* reads (evaluate.fs preconditions).
describe("Wave 4h remaining simple ev* nodes", () => {
  it("evPlanarEdges/evFaceTangentPlaneAtEdge/evApproximateBSplineCurve/evApproximateBSplineSurface are nodeable and constructible", () => {
    for (const name of ["evPlanarEdges", "evFaceTangentPlaneAtEdge", "evApproximateBSplineCurve", "evApproximateBSplineSurface"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
