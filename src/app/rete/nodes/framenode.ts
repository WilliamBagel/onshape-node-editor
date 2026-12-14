import { OnshapeNode } from "./onshapenode";
import type {
    SerializedFrame,
    SerializedNodeBase,
} from "../serialization/graph-schema-types";

/** Accent used for a frame's chrome unless the user picks another colour. */
export const DEFAULT_FRAME_COLOR = "#2f5f8f";

/**
 * #13 grouping: a frame is a plain rete node the scopes plugin can parent
 * other nodes to, but it has no inputs/outputs, so the codegen flattening
 * (which walks connection parents from the output node) can never reach it —
 * frames are presentation only. `group` on a child node holds the frame's id;
 * a frame's own `group` is its parent frame's id (nested frames).
 *
 * Collapsing (owner ask 2026-12-14, reversing the earlier removal): a
 * collapsed frame hides its descendants on the canvas (editorbase applies
 * `display:none` to descendant node/connection elements) and shows the
 * member titles stacked vertically in the frame body instead. Collapse is
 * presentation-only too — serialization/codegen ignore it except that the
 * flag itself round-trips.
 *
 * Frames serialize separately from the `nodes` array (see
 * `SerializedGraph.frames`); `FrameNode.fromJSON` rebuilds one.
 */
export class FrameNode extends OnshapeNode {
    /** Display label, shown in the frame header and editable there. */
    public label: string = "Frame";
    /** Header accent colour (hex). */
    public color: string = DEFAULT_FRAME_COLOR;
    /**
     * Collapsed state: descendants are hidden on the canvas and the
     * frame body shows the member stack (see `collapsedMembers`).
     */
    public collapsed: boolean = false;
    /**
     * Transient display titles of descendant non-frame nodes, refreshed
     * by the editor when collapse state/graph membership changes; the
     * view renders them stacked vertically while collapsed. Never
     * serialized.
     */
    public collapsedMembers: string[] = [];

    /**
     * Canvas-side collapse hook, wired by the editor (editorbase) to
     * hide/show descendants. Keep null-safe for programmatic callers.
     */
    public onCollapsedChanged: ((collapsed: boolean) => void) | null = null;

    /** Set collapse state and notify the canvas hook on change. */
    public setCollapsed(collapsed: boolean): void {
        if (this.collapsed === collapsed) {
            return;
        }
        this.collapsed = collapsed;
        this.onCollapsedChanged?.(collapsed);
    }

    constructor(label: string = "Frame") {
        super("frame", label);
        this.label = label;
        this.width = 320;
        this.height = 200;
    }

    public setTitle(newTitle: string): void {
        this.label = newTitle;
        super.setTitle(newTitle);
    }

    /** Fields `serializeGraph` writes for a frame (position filled in there). */
    public toFrameJSON(): SerializedFrame {
        return {
            id: this.id,
            label: this.label,
            color: this.color,
            collapsed: this.collapsed,
            position: null,
            size: { width: this.width, height: this.height },
            group: this.group,
        };
    }

    public static fromJSON(data: SerializedFrame): FrameNode {
        const node = new FrameNode(data.label);
        // `kind` is unused by applySerializedBase (frames are not in the
        // codegen node union), so supply the base fields only.
        node.applySerializedBase({
            id: data.id,
            position: data.position,
            size: data.size,
            group: data.group,
        } as SerializedNodeBase);
        node.label = data.label;
        node.color = data.color;
        node.collapsed = data.collapsed === true;
        node.setTitle(data.label);
        return node;
    }
}
