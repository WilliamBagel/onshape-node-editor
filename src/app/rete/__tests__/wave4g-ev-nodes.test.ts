import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4g: curvature/tangent plural+singular ev* reads (evaluate.fs shapes).
describe("Wave 4g curvature ev* nodes", () => {
  it("evEdgeCurvature(s)/evFaceCurvature(s)/evEdgeTangentLines are nodeable and constructible", () => {
    for (const name of ["evEdgeCurvature", "evEdgeCurvatures", "evFaceCurvature", "evFaceCurvatures", "evEdgeTangentLines"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
