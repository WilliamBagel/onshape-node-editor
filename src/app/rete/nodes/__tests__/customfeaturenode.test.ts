import { describe, expect, it } from "vitest";
import type { BTFeatureSpec129 } from "onshape-typescript-fetch";
import { CustomFeatureNode } from "../customfeaturenode";

/** #94 F3: getDependencies parses the namespace; it must not assume std. */
function nodeWithNamespace(namespace: string | undefined): CustomFeatureNode {
    return new CustomFeatureNode({
        btType: "BTFeatureSpec-129",
        featureType: "chamfer",
        featureTypeName: "Chamfer",
        namespace,
        languageVersion: 2770,
        parameters: [],
    } as unknown as BTFeatureSpec129);
}

describe("CustomFeatureNode.getDependencies (#94 F3)", () => {
    it("std namespace '' yields no defining-document dependency", () => {
        expect(nodeWithNamespace("").getDependencies()).toEqual([]);
        expect(nodeWithNamespace(undefined).getDependencies()).toEqual([]);
    });

    it("custom namespace yields a dependency from the parsed eid/microversion, not std ids", () => {
        const deps = nodeWithNamespace("eABC123::mXYZ789").getDependencies();
        expect(deps).toEqual([{ path: "ABC123", version: "XYZ789" }]);
        expect(deps[0].path).not.toContain("fe6ffc0ddd95b29b5a9dd532");
    });

    it("unparseable namespace yields no dependency (no invented path)", () => {
        expect(nodeWithNamespace("garbage").getDependencies()).toEqual([]);
        expect(nodeWithNamespace("eABC123").getDependencies()).toEqual([]);
        expect(nodeWithNamespace("ABC123::mXYZ789").getDependencies()).toEqual([]);
    });
});
