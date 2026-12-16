/**
 * Builds the canvas/node context-menu list. Kept out of `editorbase.ts` so the
 * row shape (icons, shortcut chips, section breaks) is unit-testable without a
 * live rete editor.
 */
import type { OnshapeNode } from "./nodes/onshapenode";
import type { CatalogEntry } from "../onshape/catalog/types";
import type { CategoryGroup } from "./catalog-node-factory";
import type { ShortcutBindings } from "../ui/editorSettings";
import {
    ACTION_ICONS,
    iconForCatalogEntry,
    iconForCategory,
    shortcutChipLabel,
} from "../customization/menu-icons";
import type { EditorContextMenuItem } from "../customization/context-menu-types";

export interface EditorContextMenuActions {
    /** Copy the current selection, or `node` when it is not part of it. */
    copy: (node?: OnshapeNode) => void | Promise<void>;
    paste: () => void | Promise<void>;
    /** Delete the current selection, or `node` when it is not part of it. */
    remove: (node?: OnshapeNode) => void | Promise<void>;
    /** Factory for a catalog leaf: creates AND adds the node at the pointer. */
    createNode: (entry: CatalogEntry) => () => void;
    /**
     * Per-graph studios (2026-12-15): shown on the define-feature node.
     * Rebinds the whole graph to another (or a new) Feature Studio.
     */
    moveGraphToStudio?: () => void | Promise<void>;
    /**
     * Per-graph studios: shown on a group instance. Assigns the group's
     * generated function to another (or a new) Feature Studio; absent =
     * the graph's own studio.
     */
    moveGroupToStudio?: (node: OnshapeNode) => void | Promise<void>;
    /**
     * Canvas-menu layout aids (owner 2026-12-15, large messy graphs):
     * auto-arrange + collapse the selection into a frame or a group.
     * Shown on the root menu; frame/group no-op on an empty selection.
     */
    organizeGraph?: () => void | Promise<void>;
    frameSelection?: () => void | Promise<void>;
    groupSelection?: () => void | Promise<void>;
}

/**
 * `context` is `"root"` for a canvas right-click or the node under the
 * pointer. Root keeps the search bar and lists the catalog by category; a node
 * menu is actions only. Both get Copy/Paste/Delete.
 */
export function buildEditorContextMenuList(
    context: "root" | OnshapeNode,
    groups: readonly CategoryGroup[],
    actions: EditorContextMenuActions,
    bindings: ShortcutBindings,
): { searchBar: boolean; list: EditorContextMenuItem[] } {
    const isRoot = context === "root";
    // Only a real node is an action target; a wire right-click arrives here as
    // a Connection and must not be passed to copy/remove as if it were a node.
    const node = isRoot || typeof (context as OnshapeNode).getTitle !== "function"
        ? undefined
        : (context as OnshapeNode);

    const actionRows: EditorContextMenuItem[] = [
        {
            key: "copy",
            label: "Copy",
            icon: ACTION_ICONS.copy,
            shortcut: shortcutChipLabel(bindings.copy),
            handler: () => actions.copy(node),
        },
        {
            key: "paste",
            label: "Paste",
            icon: ACTION_ICONS.paste,
            shortcut: shortcutChipLabel(bindings.paste),
            handler: () => actions.paste(),
        },
        {
            key: "delete",
            label: "Delete",
            icon: ACTION_ICONS.delete,
            shortcut: shortcutChipLabel(bindings.deleteSelected),
            handler: () => actions.remove(node),
        },
    ];

    // Per-graph studios (2026-12-15): the define node moves the whole
    // graph; a group instance moves only its generated function. Both are
    // pickers over the document's studios plus "New studio…".
    const studioRows: EditorContextMenuItem[] = [];
    if (node?.type === "define-feature" && actions.moveGraphToStudio !== undefined) {
        studioRows.push({
            key: "move-graph-studio",
            label: "Move graph to studio…",
            icon: "#svg-icon-arrow-right",
            handler: () => actions.moveGraphToStudio?.(),
        });
    }
    if (node?.type === "group-instance" && actions.moveGroupToStudio !== undefined) {
        studioRows.push({
            key: "move-group-studio",
            label: "Move group to studio…",
            icon: "#svg-icon-arrow-right",
            handler: () => actions.moveGroupToStudio?.(node),
        });
    }

    // Canvas-menu layout aids (owner 2026-12-15): organize + collapse the
    // selection. Root menu only; frame/group safely no-op with no selection.
    const layoutRows: EditorContextMenuItem[] = [];
    if (isRoot) {
        if (actions.organizeGraph !== undefined) {
            layoutRows.push({
                key: "organize-graph",
                label: "Organize layout",
                icon: "#svg-icon-grid-view",
                shortcut: shortcutChipLabel(bindings.organizeGraph),
                sectionStart: true,
                handler: () => actions.organizeGraph?.(),
            });
        }
        if (actions.frameSelection !== undefined) {
            layoutRows.push({
                key: "frame-selection",
                label: "Frame selection",
                icon: "#svg-icon-frame-button",
                shortcut: shortcutChipLabel(bindings.createFrame),
                handler: () => actions.frameSelection?.(),
            });
        }
        if (actions.groupSelection !== undefined) {
            layoutRows.push({
                key: "group-selection",
                label: "Group selection",
                icon: "#svg-icon-bottom-stack",
                shortcut: shortcutChipLabel(bindings.createGroup),
                handler: () => actions.groupSelection?.(),
            });
        }
    }

    // A node right-click is actions only: the catalog/search belongs to the
    // canvas menu, where "add a node here" is what the click means.
    const categories: EditorContextMenuItem[] = isRoot
        ? groups.map((group, index) => ({
            key: `category:${group.category}`,
            label: group.category,
            icon: iconForCategory(group.category),
            sectionStart: index === 0,
            handler: () => undefined,
            subitems: group.entries.map((entry) => ({
                key: `node:${group.category}:${entry.key}`,
                label: entry.name,
                icon: iconForCatalogEntry(entry),
                // The custom renderer calls this handler directly and does not
                // interpret its return value, so the action must add the node
                // itself (editorbase.createNode does).
                handler: actions.createNode(entry),
            })),
        }))
        : [];

    return { searchBar: isRoot, list: [...actionRows, ...studioRows, ...layoutRows, ...categories] };
}
