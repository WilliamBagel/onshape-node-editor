import { describe, expect, it, vi, afterEach } from "vitest";
import { waitForPaintFrames } from "../paintframes";

describe("waitForPaintFrames", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("resolves via timeout when rAF never fires (occluded frame)", async () => {
        vi.stubGlobal("requestAnimationFrame", () => 0);
        const started = Date.now();
        await waitForPaintFrames(20);
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it("resolves when double rAF fires", async () => {
        vi.stubGlobal(
            "requestAnimationFrame",
            (cb: FrameRequestCallback) => {
                queueMicrotask(() => cb(0));
                return 1;
            },
        );
        await waitForPaintFrames(5000);
    });
});
