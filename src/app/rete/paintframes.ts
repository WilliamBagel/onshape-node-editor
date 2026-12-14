/** Wait for two animation frames so Vue can paint node views before
 * measurement (fitView / settleConnections on editor open). Browsers
 * throttle rAF in backgrounded or occluded frames — potentially
 * forever — which used to stall editor init before window.controls
 * was assigned (panel UI rendered, controls undefined; live-proven
 * 2026-12-14 in an unfocused Onshape panel iframe where rAF never
 * fired). Race a timeout so init always progresses; worst case a
 * fit measures pre-paint positions and self-heals on the next Fit. */
export async function waitForPaintFrames(timeoutMs = 300): Promise<void> {
    if (typeof requestAnimationFrame !== "function") {
        return;
    }
    await Promise.race([
        new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
        new Promise<void>((resolve) => {
            setTimeout(resolve, timeoutMs);
        }),
    ]);
}
