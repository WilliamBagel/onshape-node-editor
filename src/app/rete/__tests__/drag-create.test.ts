import { describe, expect, it } from "vitest";
import { firstCompatibleKey, parameterKindForValueType, type SocketProbe } from "../drag-create";
import { OnshapeSocket } from "../onshapesockets";

/**
 * Pure decisions behind the Blender-style drag gestures: which feature-
 * parameter kind a dragged output maps to, and which socket on a freshly
 * created node a dragged wire should auto-connect to.
 */

const probe = (socket: SocketProbe): SocketProbe => socket;

describe("parameterKindForValueType", () => {
    it("maps the legal parameter kinds", () => {
        expect(parameterKindForValueType({ name: "ValueWithUnits" })).toEqual({ valueType: "numberValueWithUnits" });
        expect(parameterKindForValueType({ name: "boolean" })).toEqual({ valueType: "boolean" });
        expect(parameterKindForValueType({ name: "string" })).toEqual({ valueType: "string" });
        expect(parameterKindForValueType({ name: "Query" })).toEqual({ valueType: "Query" });
        expect(parameterKindForValueType({ name: "Enum", enumName: "ChamferMethod" }))
            .toEqual({ valueType: "Enum", enumName: "ChamferMethod" });
    });

    it("refuses value types that cannot be parameters", () => {
        for (const name of ["Vector", "Matrix", "Transform", "CoordSystem", "map", "Id", "Context", "number", "unknown"]) {
            expect(parameterKindForValueType({ name: name as never })).toBeUndefined();
        }
        expect(parameterKindForValueType(undefined)).toBeUndefined();
    });
});

describe("firstCompatibleKey", () => {
    it("prefers a compatible non-context/non-id socket over context", () => {
        const from = new OnshapeSocket("ValueWithUnits");
        const candidates = [
            { key: "context", socket: probe(new OnshapeSocket("Context")) },
            { key: "sideLength", socket: probe(new OnshapeSocket("ValueWithUnits")) },
        ];
        expect(firstCompatibleKey(candidates, probe(from))).toBe("sideLength");
    });

    it("falls back to context/id only when nothing else fits", () => {
        const from = new OnshapeSocket("Context");
        const candidates = [
            { key: "sideLength", socket: probe(new OnshapeSocket("ValueWithUnits")) },
            { key: "context", socket: probe(new OnshapeSocket("Context")) },
        ];
        expect(firstCompatibleKey(candidates, probe(from))).toBe("context");
    });

    it("returns undefined when nothing is compatible", () => {
        const from = new OnshapeSocket("String");
        const candidates = [
            { key: "transform", socket: probe(new OnshapeSocket("Transform")) },
        ];
        expect(firstCompatibleKey(candidates, probe(from))).toBeUndefined();
        expect(firstCompatibleKey(candidates, undefined)).toBeUndefined();
    });
});
