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

    it("cached (std) element yields no dependency — the geometry.fs umbrella covers it", () => {
        // Real cube element/microversion from the committed spec cache.
        // Std elements must NOT get a copy-doc triple: the umbrella import
        // already provides cube/chamfer, and a second module instance
        // would duplicate the exported symbols.
        const deps = nodeWithNamespace("e131be772abef8bcbb2fc6c9e::m1c9152a287e931645aadb489").getDependencies();
        expect(deps).toEqual([]);
    });

    it("non-std element yields its bare eid (generator refuses it loudly)", () => {
        const deps = nodeWithNamespace("eabcdef0123456789abcdef02::mabc123").getDependencies();
        expect(deps).toEqual([{ path: "abcdef0123456789abcdef02", version: "abc123" }]);
    });

    it("retained reference yields a namespaced triple import and namespaced call", () => {
        const node = new CustomFeatureNode(
            {
                btType: "BTFeatureSpec-129",
                featureType: "userfeat",
                featureTypeName: "Userfeat",
                namespace: "eabcdef0123456789abcdef02::mabc123",
                languageVersion: 2960,
                parameters: [],
            } as unknown as BTFeatureSpec129,
            {
                did: "111111111111111111111111",
                wvm: "w",
                wvmid: "222222222222222222222222",
                eid: "abcdef0123456789abcdef02",
                featureType: "userfeat",
                microversion: "abc123",
            },
        );
        expect(node.getDependencies()).toEqual([{
            path: "111111111111111111111111/222222222222222222222222/abcdef0123456789abcdef02",
            version: "abc123",
            namespace: "f_abcdef01",
        }]);
        expect(node.getFeaturescript({})).toContain("f_abcdef01::userfeat(context, id,");
        // Serialization keeps the defining document (preferred reference).
        expect(node.toJSON().spec.did).toBe("111111111111111111111111");
        expect(node.toJSON().spec.wvmid).toBe("222222222222222222222222");
    });

    it("fromJSON retains the serialized reference for later imports", () => {
        const node = new CustomFeatureNode(
            {
                btType: "BTFeatureSpec-129",
                featureType: "userfeat",
                featureTypeName: "Userfeat",
                namespace: "eabcdef0123456789abcdef02::mabc123",
                languageVersion: 2960,
                parameters: [],
            } as unknown as BTFeatureSpec129,
            {
                did: "111111111111111111111111",
                wvm: "w",
                wvmid: "222222222222222222222222",
                eid: "abcdef0123456789abcdef02",
                featureType: "userfeat",
                microversion: "abc123",
            },
        );
        const restored = CustomFeatureNode.fromJSON(node.toJSON(), () => node.getFeatureSpec());
        expect(restored.getSpecReference()?.did).toBe("111111111111111111111111");
        expect(restored.getDependencies()[0]?.namespace).toBe("f_abcdef01");
    });

    it("fromJSON prefers resolver provenance over a did-less stored reference", () => {
        // Graph saved before reference retention: data.spec.did is null.
        // The load-time resolver knows the defining document it fetched
        // the spec from; the restored node must adopt that provenance so
        // imports become namespaced triples again.
        const node = new CustomFeatureNode(
            {
                btType: "BTFeatureSpec-129",
                featureType: "userfeat",
                featureTypeName: "Userfeat",
                namespace: "eabcdef0123456789abcdef02::mabc123",
                languageVersion: 2960,
                parameters: [],
            } as unknown as BTFeatureSpec129,
        );
        const serialized = { ...node.toJSON(), spec: { ...node.toJSON().spec, did: null, wvmid: null } };
        const restored = CustomFeatureNode.fromJSON(
            serialized,
            () => node.getFeatureSpec(),
            () => ({
                did: "111111111111111111111111",
                wvm: "w",
                wvmid: "222222222222222222222222",
                eid: "abcdef0123456789abcdef02",
                featureType: "userfeat",
                microversion: "abc123",
            }),
        );
        expect(restored.getSpecReference()?.did).toBe("111111111111111111111111");
        expect(restored.getDependencies()).toEqual([{
            path: "111111111111111111111111/222222222222222222222222/abcdef0123456789abcdef02",
            version: "abc123",
            namespace: "f_abcdef01",
        }]);
        // And without a resolver reference, the stored (did-less) ref stands.
        const plain = CustomFeatureNode.fromJSON(serialized, () => node.getFeatureSpec());
        expect(plain.getSpecReference()?.did).toBeNull();
    });

    it("unparseable namespace yields no dependency (no invented path)", () => {
        expect(nodeWithNamespace("garbage").getDependencies()).toEqual([]);
        expect(nodeWithNamespace("eABC123").getDependencies()).toEqual([]);
        expect(nodeWithNamespace("ABC123::mXYZ789").getDependencies()).toEqual([]);
    });
});
