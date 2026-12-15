import { describe, expect, it } from "vitest";
import { defaultCatalog } from "../../onshape/catalog/spec-catalog";
import { createNodeFromCatalogEntry, nodeableEntries } from "../catalog-node-factory";

// Wave 4k: curvature-derivative ev* reads (evaluate.fs preconditions).
describe("Wave 4k curvature-derivative ev* nodes", () => {
  it("evEdgeCurvatureDerivative/evFaceCurvatureDerivative are nodeable and constructible", () => {
    for (const name of ["evEdgeCurvatureDerivative", "evFaceCurvatureDerivative"]) {
      const nodeable = nodeableEntries(defaultCatalog.entries).filter((e) => e.name === name);
      expect(nodeable.length, name).toBeGreaterThan(0);
      expect(createNodeFromCatalogEntry(nodeable[0]), name).not.toBeNull();
    }
  });
});
