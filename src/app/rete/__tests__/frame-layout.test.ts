import { describe, expect, it, vi } from "vitest";
import {
    BACKGROUND_Z_INDEX,
    FRAME_HEADER_HEIGHT,
    FRAME_PADDING,
    FRAME_Z_INDEX,
    collapsedFrameSize,
    computeFrameBounds,
    computeOrganizeLayout,
    computeOrganizeLayoutWithFrames,
    frameDescendantIds,
    installFrameSizeSync,
    measureElementSize,
    pinFrameElement,
    syncNodeSize,
    type SizableNode,
} from "../modified-rete/frame-layout";
import { CONNECTION_RAISED_Z_INDEX, CONNECTION_Z_INDEX } from "../modified-rete/connection-raise";

function fakeElement(overrides: Record<string, unknown> = {}): HTMLElement {
    return {
        getBoundingClientRect: () => ({ width: 220, height: 150 }),
        offsetWidth: 220,
        offsetHeight: 150,
        clientWidth: 220,
        clientHeight: 150,
        scrollWidth: 220,
        scrollHeight: 150,
        style: {} as CSSStyleDeclaration,
        ...overrides,
    } as unknown as HTMLElement;
}

describe("computeFrameBounds", () => {
    it("encloses every box with 16px padding on all sides", () => {
        const bounds = computeFrameBounds([
            { left: 100, top: 50, right: 320, bottom: 200 },
            { left: 400, top: 300, right: 620, bottom: 450 },
        ]);
        expect(bounds).toEqual({ left: 84, top: 34, width: 552, height: 432 });
        expect(bounds.left).toBe(100 - FRAME_PADDING);
        expect(bounds.top).toBe(50 - FRAME_PADDING);
    });

    it("returns zero bounds for no boxes", () => {
        expect(computeFrameBounds([])).toEqual({ left: 0, top: 0, width: 0, height: 0 });
    });

    it("uses measured (expanded) sizes, not stale model sizes", () => {
        // A node whose model says 220x150 but whose rendered content is
        // 220x420 (expanded Definition) must drive the frame height.
        const element = fakeElement({ scrollHeight: 420, offsetHeight: 150 });
        const size = measureElementSize(element, 1);
        expect(size).toEqual({ width: 220, height: 420 });

        const bounds = computeFrameBounds([
            { left: 0, top: 0, right: size.width, bottom: size.height },
        ]);
        expect(bounds.height).toBe(420 + 2 * FRAME_PADDING);
    });

    it("divides the bounding rect by zoom but not the scroll size", () => {
        const element = fakeElement({
            getBoundingClientRect: () => ({ width: 440, height: 300 }),
            offsetWidth: 0,
            offsetHeight: 0,
            clientWidth: 0,
            clientHeight: 0,
            scrollWidth: 0,
            scrollHeight: 0,
        });
        expect(measureElementSize(element, 2)).toEqual({ width: 220, height: 150 });
    });
});

describe("syncNodeSize", () => {
    it("writes the rendered size into the model the scopes plugin reads", () => {
        const node: SizableNode = { id: "n", width: 220, height: 150, group: "f" };
        const view = { element: fakeElement({ scrollHeight: 420 }), position: { x: 0, y: 0 } };
        expect(syncNodeSize(node, view, 1)).toBe(true);
        expect(node).toMatchObject({ width: 220, height: 420 });

        // No change on the second pass: no refit loop.
        expect(syncNodeSize(node, view, 1)).toBe(false);
    });

    it("is a no-op without a view", () => {
        const node: SizableNode = { id: "n", width: 220, height: 150, group: null };
        expect(syncNodeSize(node, undefined, 1)).toBe(false);
    });
});

describe("frame layering", () => {
    it("stacks background < frame < connection < raised connection < node", () => {
        expect(BACKGROUND_Z_INDEX).toBeLessThan(FRAME_Z_INDEX);
        expect(FRAME_Z_INDEX).toBeLessThan(CONNECTION_Z_INDEX); // OutlineConnection svg z-index
        expect(CONNECTION_Z_INDEX).toBeLessThan(CONNECTION_RAISED_Z_INDEX); // selected node raise
        expect(CONNECTION_RAISED_Z_INDEX).toBeLessThan(0); // node wrappers
    });

    it("pins the frame element after the background with the frame z-index", () => {
        const background = fakeElement();
        background.classList = { contains: () => false } as never;
        const connection = fakeElement();
        const frame = fakeElement();
        const node = fakeElement();
        const children = [background, connection, frame, node];
        const holder = {
            children,
            firstChild: background,
            querySelector: (selector: string) =>
                selector.includes("background") || selector.includes("fill-area") ? background : null,
            insertBefore(target: HTMLElement, reference: HTMLElement | null) {
                const from = children.indexOf(target);
                if (from >= 0) children.splice(from, 1);
                const at = reference == null ? children.length : children.indexOf(reference);
                children.splice(at, 0, target);
                return target;
            },
        } as unknown as HTMLElement;
        // nextSibling wiring the pin helper relies on.
        Object.defineProperty(background, "nextSibling", { get: () => connection });
        (frame as { parentNode: unknown }).parentNode = holder;

        pinFrameElement(holder, frame);

        expect((frame.style as unknown as Record<string, string>).zIndex).toBe(String(FRAME_Z_INDEX));
        expect(children.indexOf(background)).toBeLessThan(children.indexOf(frame));
        expect(children.indexOf(frame)).toBeLessThan(children.indexOf(connection));
    });
});

describe("installFrameSizeSync", () => {
    it("re-fits the parent frame when a grouped node's rendered size changes", async () => {
        const child: SizableNode = { id: "child", width: 220, height: 150, group: "frame" };
        const frame: SizableNode = { id: "frame", width: 100, height: 100, group: null };
        const element = fakeElement({ scrollHeight: 420 });
        (element as { firstElementChild: null }).firstElementChild = null;
        const nodeViews = new Map([
            ["child", { element, position: { x: 0, y: 0 } }],
            ["frame", { element: fakeElement(), position: { x: 0, y: 0 } }],
        ]);
        const pipes: Array<(context: unknown) => unknown> = [];
        const area = {
            nodeViews,
            area: { transform: { k: 1 } },
            addPipe(pipe: (context: unknown) => unknown) {
                pipes.push(pipe);
                return () => { };
            },
        };
        const scopes = { update: vi.fn(async (_id: string) => { }) };
        const host = {
            area,
            editor: {
                getNodes: () => [child, frame],
                getNode: (id: string) => [child, frame].find((n) => n.id === id),
            },
            scopes,
            isFrame: (id: string) => id === "frame",
        };
        const sync = installFrameSizeSync(host as never);

        for (const pipe of pipes) {
            pipe({ type: "noderesized", data: { id: "child" } });
        }
        // Flush the scheduled (rAF/microtask) refit.
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(child.height).toBe(420);
        expect(scopes.update).toHaveBeenCalledWith("frame");
        sync.dispose();
    });
});

describe("collapsedFrameSize / frameDescendantIds", () => {
    it("reserves the full rendered height for the empty placeholder row", () => {
        // Header (33px including vertical padding/border) + frame borders
        // + stack padding + one 22px empty row must all fit in the frame.
        expect(collapsedFrameSize(0).height).toBe(69);
    });

    it("accounts for every stacked row and the gaps between rows", () => {
        // 2px frame border + 33px header + 12px stack padding +
        // 3×22px rows + 2×2px gaps = 117px.
        expect(collapsedFrameSize(3).height).toBe(117);
        expect(collapsedFrameSize(3).width).toBe(280);
    });

    it("walks nested frames breadth-first, excluding the frame itself", () => {
        const nodes = [
            { id: "f1", group: null },
            { id: "a", group: "f1" },
            { id: "f2", group: "f1" },
            { id: "b", group: "f2" },
            { id: "outside", group: null },
        ];
        expect(frameDescendantIds(nodes, "f1")).toEqual(["a", "f2", "b"]);
        expect(frameDescendantIds(nodes, "f2")).toEqual(["b"]);
        expect(frameDescendantIds(nodes, "outside")).toEqual([]);
    });
});

describe("computeOrganizeLayout", () => {
    const node = (id: string, x: number, y: number, width = 200, height = 100) => ({ id, x, y, width, height });

    it("places dependency chains into successive columns, stacked by y", () => {
        const layout = computeOrganizeLayout(
            [node("a", 900, 300), node("b", 100, 100), node("c", 500, 200), node("d", 50, 400)],
            [
                { source: "b", target: "c" },
                { source: "c", target: "a" },
            ],
        );
        expect(layout.get("b")?.x).toBe(80);
        expect(layout.get("d")?.x).toBe(80); // unconnected stays in column 0
        expect(layout.get("d")?.y).toBeGreaterThan(layout.get("b")!.y);
        expect(layout.get("c")!.x).toBeGreaterThan(layout.get("b")!.x);
        expect(layout.get("a")!.x).toBeGreaterThan(layout.get("c")!.x);
    });

    it("is finite on cycles", () => {
        const layout = computeOrganizeLayout(
            [node("a", 0, 0), node("b", 0, 200)],
            [
                { source: "a", target: "b" },
                { source: "b", target: "a" },
            ],
        );
        for (const pos of layout.values()) {
            expect(Number.isFinite(pos.x)).toBe(true);
            expect(Number.isFinite(pos.y)).toBe(true);
        }
    });

    it("orders columns by barycenter of placed sources, not stale y (owner 2026-12-15)", () => {
        // s1 (feeds t2) sits low, s2 (feeds t1) sits high today; column 0
        // sorts by y (s2 first). Column 1 must follow its sources: t1 above
        // t2 even though t2's current y is smaller.
        const layout = computeOrganizeLayout(
            [
                node("s1", 0, 900),
                node("s2", 0, 10),
                node("t1", 0, 800),
                node("t2", 0, 20),
            ],
            [
                { source: "s1", target: "t2" },
                { source: "s2", target: "t1" },
            ],
        );
        expect(layout.get("s2")!.y).toBeLessThan(layout.get("s1")!.y);
        expect(layout.get("t1")!.y).toBeLessThan(layout.get("t2")!.y);
    });
});

describe("computeOrganizeLayoutWithFrames (owner 2026-12-16)", () => {
    const fnode = (id: string, x: number, y: number, group: string | null, isFrame = false, width = 200, height = 100) =>
        ({ id, x, y, width, height, group, isFrame });

    it("moves a collapsed frame as one block; members keep relative offsets", () => {
        const layout = computeOrganizeLayoutWithFrames(
            [
                fnode("src", 0, 0, null),
                fnode("frame", 900, 900, null, true, 280, 82),
                fnode("m1", 920, 950, "frame"),
                fnode("m2", 920, 1100, "frame"),
            ],
            [
                { source: "src", target: "m1" },
                { source: "m2", target: "src" },
            ],
        );
        // src -> frame (via m1), frame -> src (via m2): cycle at unit level
        // stays finite; members ride the frame delta unchanged relative.
        const framePos = layout.get("frame")!;
        expect(Number.isFinite(framePos.x)).toBe(true);
        expect(layout.get("m1")!.x - framePos.x).toBe(20);
        expect(layout.get("m1")!.y - framePos.y).toBe(50);
        expect(layout.get("m2")!.y - layout.get("m1")!.y).toBe(150);
    });

    it("places a frame feeding an outside node in an earlier column", () => {
        const layout = computeOrganizeLayoutWithFrames(
            [
                fnode("frame", 0, 0, null, true, 280, 82),
                fnode("inner", 20, 40, "frame"),
                fnode("out", 0, 0, null),
            ],
            [{ source: "inner", target: "out" }],
        );
        expect(layout.get("frame")!.x).toBe(80);
        expect(layout.get("out")!.x).toBeGreaterThan(layout.get("frame")!.x);
        expect(layout.get("inner")!.x).toBe(layout.get("frame")!.x + 20);
    });

    it("ignores members' internal edges for unit depth (no self-loops)", () => {
        const layout = computeOrganizeLayoutWithFrames(
            [
                fnode("frame", 500, 500, null, true),
                fnode("a", 520, 540, "frame"),
                fnode("b", 520, 700, "frame"),
                fnode("solo", 0, 0, null),
            ],
            [
                { source: "a", target: "b" },
                { source: "b", target: "a" },
            ],
        );
        // Internal cycle must not push the frame (or solo) out of column 0.
        expect(layout.get("frame")!.x).toBe(80);
        expect(layout.get("solo")!.x).toBe(80);
    });
});
