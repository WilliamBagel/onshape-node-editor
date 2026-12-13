/**
 * attributeErrorToNodes (error-badge attribution, P0 #2 follow-up):
 * quoted node ids win; unique titles in title position are the fallback;
 * ambiguous titles and unrelated hex never attribute.
 */
import { describe, expect, it } from "vitest";
import { attributeErrorToNodes } from "../errorAttribution";

const node = (id: string, title: string) => ({ id, getTitle: () => title });
const NODES = [
    node("40996ccf8f607800", "Chamfer"),
    node("19a095e15d723b87", "qCreatedBy"),
    node("aaaaaaaaaaaaaaaa", "Cube"),
    node("bbbbbbbbbbbbbbbb", "Cube"),
];

describe("attributeErrorToNodes", () => {
    it("matches a quoted 16-hex node id", () => {
        expect(attributeErrorToNodes('Graph validation failed: node "40996ccf8f607800" input "entities"', NODES))
            .toEqual(["40996ccf8f607800"]);
    });

    it("matches multiple quoted ids in order, deduped", () => {
        expect(attributeErrorToNodes('"19a095e15d723b87" then "40996ccf8f607800" then "19a095e15d723b87"', NODES))
            .toEqual(["19a095e15d723b87", "40996ccf8f607800"]);
    });

    it("ignores quoted hex that is not a node id (element ids, hashes)", () => {
        expect(attributeErrorToNodes('Feature Studio 28bb3df40e7477aab1015c10 does not define "myNewFeature"', NODES))
            .toEqual([]);
    });

    it("falls back to a unique title at message start", () => {
        expect(attributeErrorToNodes('qCreatedBy: input "featureId" of qCreatedBy is not connected and has no literal value.', NODES))
            .toEqual(["19a095e15d723b87"]);
    });

    it("falls back to a unique title in a (title ...) clause", () => {
        expect(attributeErrorToNodes('Node "CustomFeature" (title "Chamfer", id "xyz"): muted pass-through', NODES))
            .toEqual(["40996ccf8f607800"]);
    });

    it("refuses ambiguous titles", () => {
        expect(attributeErrorToNodes('Cube: something broke', NODES)).toEqual([]);
    });

    it("refuses title mentions mid-sentence", () => {
        expect(attributeErrorToNodes('the Chamfer node could not be reached', NODES)).toEqual([]);
    });

    it("returns [] for generic structural errors", () => {
        expect(attributeErrorToNodes('Generated FeatureScript is structurally invalid: no Define Feature was emitted', NODES))
            .toEqual([]);
    });
});
