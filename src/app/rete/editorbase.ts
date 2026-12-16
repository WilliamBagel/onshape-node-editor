import { attributeErrorToNodes } from "./errorAttribution";
import { inject } from 'vue';
import { NodeEditor, getUID } from "rete";
import { Area2D, AreaExtensions, AreaPlugin, Drag } from "rete-area-plugin";
import { VuePlugin, Presets as VuePresets } from "rete-vue-plugin";
import { addCustomBackground } from "../customization/custom-background";
import { ResizeController } from "../utils/resizecontroller";
import { ConnectionSnappingPlugin, useConnectionSnapping } from "./connection-snapping/connectionsnapping";
import { elementsFromPoint, findSocket } from "./connection-snapping/utils";
import type { SocketData } from "rete-connection-plugin";
import { firstCompatibleKey, notifyDragMessage, parameterKindForValueType, type SocketProbe } from "./drag-create";
import { Schemes, AreaExtra, Connection, OnshapeSocketData } from "./types";
import { checkKey } from '@rwh/keystrokes'

import {
    ClassicFlow,
    getSourceTarget
} from 'rete-connection-plugin';

import CustomFeatureComp from '../customization/OnshapeNode.vue';
import OutlineConnection from '../customization/OutlineConnection.vue';
import { ExtractPayload } from "rete-vue-plugin/_types/presets/classic/types";
import CustomControl from "../customization/controls/QuantityControl.vue";
import { OnshapeInputControl } from "./controls/onshapeinputcontrol"
import { Zoom } from "./modified-rete/improvedzoom";
import OnshapeSocketComponent from "../customization/OnshapeSocket.vue";
import { OnshapeSocket } from "./onshapesockets";
import { TranslateLock } from "../utils/translatelock";
import { getConnectionIO, getConnectionNodes } from "./utils";
import { CustomFeatureNode } from "./nodes/customfeaturenode";
import { snapGrid } from "./modified-rete/areasnap";
import { StyleSettings } from "./stylesettings";
import { CustomConnectionPlugin } from "./customconnectionplugin";
import { OnshapeNode } from "./nodes/onshapenode";
import { FrameNode } from "./nodes/framenode";
import FrameNodeView from "../customization/FrameNodeView.vue";
import MathExpressionNodeView from "../customization/MathExpressionNodeView.vue";
import { MathExpressionNode } from "./nodes/mathexpressionnode";
import { ScopesPlugin, Presets as ScopesPresets } from 'rete-scopes-plugin';
import { DataflowEngine } from 'rete-engine';
import { FixSelector } from './modified-rete/fixselector';
import { installNodeOrder, NodeOrderKeeper } from './modified-rete/nodeorder';
import { installConnectionRaise, syncConnectionRaise } from './modified-rete/connection-raise';
import { FRAME_HEADER_HEIGHT, FRAME_PADDING, areaZoom, collapsedFrameSize, computeFrameBounds, computeOrganizeLayout, computeOrganizeLayoutWithFrames, frameDescendantIds, installFrameSizeSync, pinFrameElement, syncNodeSize } from './modified-rete/frame-layout';
import { clampNodePlacement } from './modified-rete/node-placement';
import { generateDebugEvaluation, generateFeatureStudioSource, describeGeneratedFeature, GeneratedFeatureDescription } from "./graph-codegen";
import { deserializeGraphText, serializeGraph as serializeEditorGraph } from "./serialization/graph-serializer";
import { pruneInvalidNodes, type SanitizeReport } from "./graph-sanitize";
import type { FeatureSpecReference, SpecResolver } from "./serialization/graph-schema-types";
import { editorSettings, applyCanvasPreferences, type EditorPreferences } from "../ui/editorSettings";
import { ContextMenuPlugin } from "rete-context-menu-plugin";
import { editorContextMenuPreset } from "./editor-context-menu";
import { buildEditorContextMenuList } from "./editor-context-menu-items";
import { chooseOption } from "../ui/dialog";
import { captureClipboard, planPaste, restoreClipboardNode, type ClipboardSnapshot } from "./clipboard";
import { propagateMathReturnType, syncMathInputType } from "./math-type-propagation";
import { wireEndColorKey } from "./wire-color";
import { connectionColorKey, parseValueType } from "../onshape-utils/valuetypes";
import { defaultCatalog } from "../onshape/catalog/spec-catalog";
import type { CatalogEntry } from "../onshape/catalog/types";
import { createArrayNode, createMathExpressionNode, createNodeFromCatalogEntry, createUtilityNode, groupByCategory, nodeableEntries, type ArrayNodeVariant } from "./catalog-node-factory";
import { cachedSpecResolver } from "../onshape/feature-spec-cache";
import { GroupNode } from "./nodes/groupinstancenode";
import { DefineFeatureNode, type DefineFeatureState } from "./nodes/definefeaturenode";
import { AutoInputNode, AUTO_INPUT_OUTPUT_KEY, AUTO_INPUT_VALUE_KEY } from "./nodes/autoinputnode";
import { assertGroupableSelection, commonGroupParent, createGroupDefinition, extractBoundarySockets, wouldCreateGroupCycle, type GroupDefinition, type GroupSocketPatch } from "./groups/groupmodel";
import { GroupEditorController, type GroupBoundaryState } from "./groups/group-editor";
import { waitForPaintFrames } from './paintframes';
export { waitForPaintFrames } from './paintframes';
import { isAccumulateHeld, modifierCheckKey } from "./selection-modifiers";


export { modifierCheckKey } from "./selection-modifiers";

// import { accumulateOnCtrl, MySelector, selectableNodes } from "./testselector";

// Module-level app reference for access from Rete components
import type { DebugLinesResult, DebugNodeSource, DebugSelection } from "../onshape-utils/evalfeaturescript";
import { camelize } from "../utils/stringutils";

export let reteAppInstance: any = null;

export type StudioEvents = {
    build: () => Promise<string | undefined>;
    /**
     * The custom feature the graph defines, for `Run` (#2): `featureType`, a
     * display name and a value for each declared parameter. Pure graph
     * inspection — no Onshape call, no generated source.
     */
    describe: () => GeneratedFeatureDescription;
}

export type EditorControls = {
    studioEvents: StudioEvents
    /** #6: the open graph as a serialized JSON document (schema v2). */
    serializeGraph: () => string
    /**
     * #6: replace the editor's contents with the graph in `reteJSON`.
     * Returns the loaded node count and any non-fatal load warnings.
     * Throws (leaving the current graph untouched) when the document
     * cannot be loaded.
     */
    loadGraph: (reteJSON: string, resolveSpec: SpecResolver) => Promise<{ nodes: number; warnings: string[] }>
    /** Snapshot history (usability P0 #1): revert/reapply the last structural graph change. */
    undo: () => Promise<boolean>
    /** Attribute a Build error message to the node it names (badge in header). */
    reportBuildError: (message: string) => Promise<string[]>
    clearNodeErrors: () => Promise<void>
    redo: () => Promise<boolean>
    /**
     * Prune genuinely invalid/orphaned nodes (transient group boundary cards
     * outside group editing, duplicate ids, unresolved feature specs, nodes
     * that cannot produce a FeatureScript line). Logs what was pruned and
     * why through the app build log. Never prunes validator failures.
     */
    sanitizeGraph: () => Promise<SanitizeReport>
    /** The canvas's node paint order, bottom-most first (#27 / DR-007). */
    getNodeOrder: () => string[]
    /**
     * #30: select a node by id, replacing the current selection. Used by the
     * design-check surface's "Locate" action; a no-op for an unknown id.
     */
    selectNode: (nodeId: string) => Promise<void>
    /** #36: zoom the canvas to fit all nodes (the Fit view shortcut). */
    fitView: () => Promise<void>
    /** #36: remove the selected nodes; returns how many were removed. */
    deleteSelectedNodes: () => Promise<number>
    /** Copy the selection (or one right-clicked node) into the editor clipboard. */
    copySelection: (fallbackNode?: OnshapeNode) => number
    /** Paste the editor clipboard with fresh ids; returns the pasted count. */
    pasteClipboard: () => Promise<number>
    /** #13: wrap the selected non-frame nodes in a new frame. Null when nothing is selected. */
    createFrameFromSelection: () => Promise<FrameNode | null>
    /** #13: flip a frame's collapsed state; descendants hide/show in place. */
    toggleFrameCollapsed: (frameId: string) => Promise<void>
    /** Automatic layout: longest-path columns, stacked vertically. */
    organizeGraph: () => Promise<void>
    /** #14: Tab — enter the selected group instance, or exit one level. */
    toggleGroupEdit: () => Promise<string[]>
    /** #14: topbar breadcrumb — exit until `depth` levels remain (0 = top level). */
    exitGroupTo: (depth: number) => Promise<string[]>
    /** #14: current group-edit breadcrumb (syncs App groupEditing on canvas entry). */
    getGroupBreadcrumb: () => string[]
    /** #14: Tab hint — true when Tab can actually enter/exit a group. */
    canToggleGroupEdit: () => boolean
    /** #14: M — mute the selected nodes; returns how many changed. */
    toggleMuteSelected: () => Promise<number>
    /** #14: known group definitions, for placing another instance. */
    listGroupDefinitions: () => GroupDefinition[]
    /** #14: place another instance of a group definition. */
    addGroupInstance: (definitionId: string) => Promise<GroupNode | null>
    /** #14: wrap the selected non-frame nodes in a new group definition. */
    createGroupFromSelection: () => Promise<GroupNode | null>
    /** #14: boundary configuration for the group currently being edited. */
    getGroupBoundaryState: () => GroupBoundaryState | null
    /** #14: true when `nodeId` is the Start/End card of the group being edited. */
    isGroupBoundaryNode: (nodeId: string) => boolean
    /** #14: expose one member socket as a group input/output. */
    addGroupBoundarySocket: (direction: "input" | "output", nodeId: string, socketKey: string) => Promise<boolean>
    /** #14: create an arbitrary (unbound) group input/output. */
    addGroupBoundarySocketAny: (direction: "input" | "output", label: string, valueType?: string) => Promise<boolean>
    /** #14: rename or retype an existing group boundary socket. */
    updateGroupBoundarySocket: (socketId: string, patch: GroupSocketPatch, direction?: "input" | "output") => Promise<boolean>
    /** #14: remove a group boundary socket. */
    removeGroupBoundarySocket: (socketId: string, direction?: "input" | "output") => Promise<boolean>
    /** Loop settings for the group being edited (null clears). */
    setGroupLoopSettings: (settings: { boundType: "count" | "array"; carried: string[] } | null) => Promise<boolean>
    /** #14: register the callback fired on live boundary changes. */
    setGroupBoundaryChangedCallback?: (cb: (() => void) | null) => void
    /** Feature-signature editor: true when `nodeId` is a Define Feature node. */
    isDefineFeatureNode: (nodeId: string) => boolean
    /** Feature parameters for the targeted node (explicit id, else the
     *  selected Define Feature node, else the first one in the graph). */
    getDefineFeatureState: (nodeId?: string) => DefineFeatureState | null
    /** Rename the feature (annotation + node title). */
    setDefineFeatureName: (name: string, nodeId?: string) => Promise<boolean>
    /** Add a feature parameter; rebuilds the `definition.*` output sockets. */
    addDefineFeatureParameter: (name: string, valueType: string, nodeId?: string) => Promise<boolean>
    /** Rename/retype one feature parameter by its output socket key. */
    updateDefineFeatureParameter: (socketKey: string, patch: { name?: string; valueType?: string; enumName?: string; defaultValue?: string; uiHint?: string; filter?: string }, nodeId?: string) => Promise<boolean>
    /** Remove one feature parameter by its output socket key. */
    removeDefineFeatureParameter: (socketKey: string, nodeId?: string) => Promise<boolean>
    /** #36: apply live canvas preferences (grid visibility) without a reload. */
    applyPreferences: (prefs: EditorPreferences) => void
    /** #8: create a node from a catalog entry at a canvas position (default: viewport centre). */
    addNodeFromCatalog: (entry: CatalogEntry, position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #73: create an array/iteration node by variant (palette "Array" group). */
    addArrayNode: (variant: ArrayNodeVariant, position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #73: create a math expression node (palette "Math" group). */
    addMathExpressionNode: (position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #73: create a curated utility node by id (palette "Utility" group). */
    addUtilityNode: (utilityId: string, position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /**
     * #16: debug-grid sources for the #15 harness — one statement block per
     * non-frame node, and one selection per output socket.
     */
    debugSources?: () => { nodes: DebugNodeSource[]; selections: DebugSelection[] }
    /** Debug-grid assembled-source evaluation; `null` when the graph does not build. */
    debugEvaluation?: () => Promise<DebugLinesResult | null>
    destroy: () => void
}

export type EditorBaseInfo = {
    editor: NodeEditor<Schemes>,
    area: AreaPlugin<Schemes, AreaExtra>,
    connection: ConnectionSnappingPlugin<Schemes, AreaExtra>,
    studioEvents: StudioEvents,
    /** Owner of the node paint order (#27); the save path reads `getOrder()`. */
    nodeOrder: NodeOrderKeeper<Schemes, Area2D<Schemes> | AreaExtra>,
    /** #36: snap modifier — prefer the settings store so rebinding is live. */
    snapModifier: () => string,
    /** #36: accumulate modifier — prefer the settings store so rebinding is live. */
    accumulateModifier: () => string,
    /** #36: fit all nodes in view. */
    fitView: () => Promise<void>
    /** #36: remove selected nodes, returning the count. */
    deleteSelectedNodes: () => Promise<number>
    /** Copy the selection (or one right-clicked node) into the editor clipboard. */
    copySelection: (fallbackNode?: OnshapeNode) => number
    /** Paste the editor clipboard with fresh ids; returns the pasted count. */
    pasteClipboard: () => Promise<number>
    /** #13: wrap the selected non-frame nodes in a new frame. Null when nothing is selected. */
    createFrameFromSelection: () => Promise<FrameNode | null>
    /** #13: flip a frame's collapsed state; descendants hide/show in place. */
    toggleFrameCollapsed: (frameId: string) => Promise<void>
    /** Automatic layout: longest-path columns, stacked vertically. */
    organizeGraph: () => Promise<void>
    /** #14: Tab — enter the selected group instance, or exit one level. */
    toggleGroupEdit: () => Promise<string[]>
    /** #14: topbar breadcrumb — exit until `depth` levels remain (0 = top level). */
    exitGroupTo: (depth: number) => Promise<string[]>
    /** #14: current group-edit breadcrumb (syncs App groupEditing on canvas entry). */
    getGroupBreadcrumb: () => string[]
    /** #14: M — mute the selected nodes; returns how many changed. */
    toggleMuteSelected: () => Promise<number>
    /** #14: known group definitions, for placing another instance. */
    listGroupDefinitions: () => GroupDefinition[]
    /** #14: place another instance of a group definition. */
    addGroupInstance: (definitionId: string) => Promise<GroupNode | null>
    /** #14: wrap the selected non-frame nodes in a new group definition. */
    createGroupFromSelection: () => Promise<GroupNode | null>
    /** #14: boundary configuration for the group currently being edited. */
    getGroupBoundaryState: () => GroupBoundaryState | null
    /** #14: true when `nodeId` is the Start/End card of the group being edited. */
    isGroupBoundaryNode: (nodeId: string) => boolean
    /** #14: expose one member socket as a group input/output. */
    addGroupBoundarySocket: (direction: "input" | "output", nodeId: string, socketKey: string) => Promise<boolean>
    /** #14: create an arbitrary (unbound) group input/output. */
    addGroupBoundarySocketAny: (direction: "input" | "output", label: string, valueType?: string) => Promise<boolean>
    /** #14: rename or retype an existing group boundary socket. */
    updateGroupBoundarySocket: (socketId: string, patch: GroupSocketPatch, direction?: "input" | "output") => Promise<boolean>
    /** #14: remove a group boundary socket. */
    removeGroupBoundarySocket: (socketId: string, direction?: "input" | "output") => Promise<boolean>
    /** Loop settings for the group being edited (null clears). */
    setGroupLoopSettings: (settings: { boundType: "count" | "array"; carried: string[] } | null) => Promise<boolean>
    /** #14: register the callback fired on live boundary changes. */
    setGroupBoundaryChangedCallback?: (cb: (() => void) | null) => void
    /** Feature-signature editor: true when `nodeId` is a Define Feature node. */
    isDefineFeatureNode: (nodeId: string) => boolean
    /** Feature parameters for the targeted node (explicit id, else the
     *  selected Define Feature node, else the first one in the graph). */
    getDefineFeatureState: (nodeId?: string) => DefineFeatureState | null
    /** Rename the feature (annotation + node title). */
    setDefineFeatureName: (name: string, nodeId?: string) => Promise<boolean>
    /** Add a feature parameter; rebuilds the `definition.*` output sockets. */
    addDefineFeatureParameter: (name: string, valueType: string, nodeId?: string) => Promise<boolean>
    /** Rename/retype one feature parameter by its output socket key. */
    updateDefineFeatureParameter: (socketKey: string, patch: { name?: string; valueType?: string; enumName?: string; defaultValue?: string; uiHint?: string; filter?: string }, nodeId?: string) => Promise<boolean>
    /** Remove one feature parameter by its output socket key. */
    removeDefineFeatureParameter: (socketKey: string, nodeId?: string) => Promise<boolean>
    /** #36: apply live canvas preferences (grid visibility). */
    applyPreferences: (prefs: EditorPreferences) => void
    /** #14: Tab hint — true when Tab can actually enter/exit a group. */
    canToggleGroupEdit: () => boolean
    /** #8: create a node from a catalog entry. */
    addNodeFromCatalog: (entry: CatalogEntry, position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #73: create an array/iteration node by variant. */
    addArrayNode: (variant: ArrayNodeVariant, position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #73: create a math expression node. */
    addMathExpressionNode: (position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #73: create a curated utility node by id. */
    addUtilityNode: (utilityId: string, position?: { x: number; y: number }) => Promise<OnshapeNode | null>
    /** #6: the open graph as a serialized JSON document (schema v2). */
    serializeGraph: () => string
    /** #6: replace the editor's contents with a stored graph. */
    loadGraph: (reteJSON: string, resolveSpec: SpecResolver) => Promise<{ nodes: number; warnings: string[] }>
    /** Snapshot history (usability P0 #1): revert/reapply the last structural graph change. */
    undo: () => Promise<boolean>
    /** Attribute a Build error message to the node it names (badge in header). */
    reportBuildError: (message: string) => Promise<string[]>
    clearNodeErrors: () => Promise<void>
    redo: () => Promise<boolean>
    /**
     * Prune genuinely invalid/orphaned nodes (transient group boundary cards
     * outside group editing, duplicate ids, unresolved feature specs, nodes
     * that cannot produce a FeatureScript line). Logs what was pruned and
     * why through the app build log. Never prunes validator failures.
     */
    sanitizeGraph: () => Promise<SanitizeReport>
    /** #30: select a node by id; used by the design-check surface's Locate. */
    selectNode: (nodeId: string) => Promise<void>
    /**
     * #16: debug-grid sources for the #15 harness — one statement block per
     * non-frame node, and one selection per output socket.
     */
    debugSources: () => { nodes: DebugNodeSource[]; selections: DebugSelection[] }
    /**
     * Debug-grid assembled-source evaluation (owner ask 2026-12-14):
     * the full codegen body lines + every bound variable, for the
     * eval-API data viewer. `null` when the graph does not build.
     */
    debugEvaluation: () => Promise<DebugLinesResult | null>
}

/**
 * Assemble the public EditorControls from an editorBase result (#98 item 3):
 * both entries (editor.ts/devEditor.ts) previously hand-copied the same
 * ~35-field return object. Internals (editor/area/connection/nodeOrder/
 * snap+accumulate modifiers) are withheld; getNodeOrder/destroy/selectNode
 * are derived here. selectNode stays a labelled no-op (#30) — neither
 * entry's sample graph exposes a host selection API yet.
 */
export function assembleEditorControls(base: EditorBaseInfo, sourceLabel: string): EditorControls {
    const {
        editor: _editor,
        area: _area,
        connection: _connection,
        nodeOrder,
        snapModifier: _snapModifier,
        accumulateModifier: _accumulateModifier,
        ...controls
    } = base;
    return {
        ...controls,
        getNodeOrder: () => nodeOrder.getOrder(),
        destroy: () => base.area.destroy(),
        selectNode: async (nodeId: string): Promise<void> => {
            console.warn(`${sourceLabel}: selectNode(${nodeId}) is a no-op`);
        },
    };
}

export async function editorBase(container: HTMLElement, appOverride?: any): Promise<EditorBaseInfo> {
    // #98: callers that await (dynamic devEditor import) must capture the
    // app handle synchronously in mounted() and pass it in — Vue inject()
    // only resolves during synchronous setup/mounted execution.
    const app = appOverride ?? inject('app');
    if (app == null) {
        console.error('app could not be found');
    }
    reteAppInstance = app;

    const styleSettings = new StyleSettings();
    OnshapeSocket.setStyleSettings(styleSettings);

    const editor = new NodeEditor<Schemes>();
    const area = new AreaPlugin<Schemes, AreaExtra>(container);
    const connection = new CustomConnectionPlugin<Schemes, AreaExtra>(styleSettings);
    const vueRender = new VuePlugin<Schemes, AreaExtra>();

    vueRender.addPreset(
        VuePresets.classic.setup({
            customize: {
                node(context: any) {
                    if (context.payload instanceof FrameNode) {
                        return FrameNodeView;
                    }
                    if (context.payload instanceof MathExpressionNode) {
                        return MathExpressionNodeView;
                    }
                    if (context.payload instanceof OnshapeNode) {
                        return CustomFeatureComp;
                    }
                    return VuePresets.classic.Node;
                },
                socket() {
                    return OnshapeSocketComponent;
                },
                connection() {
                    return OutlineConnection;
                },
                control(data: ExtractPayload<Schemes, 'control'>) {
                    console.log(data);
                    const control = data.payload;
                    if (control instanceof OnshapeInputControl) {
                        return CustomControl;
                    }
                    console.warn('Invalid control not added', data);
                }
            },
            socketPositionWatcher: connection.socketPositionWatcher
        })
    );

    // const drag = new Drag({
    //     down: () => {
    //         if (TranslateLock.isLocked()) {
    //             return false;
    //         }
    //         return true;
    //     },
    //     move: () => {
    //         return true;
    //     }
    // });
    // area.area.setDragHandler(drag);

    area.addPipe((context) => {
        if (context.type === 'nodepicked' && TranslateLock.isLocked()) {
            return;
        }
        return context;
    })

    let snappedType: string;

    useConnectionSnapping(connection, area,
        (payload) => {
            if (payload['target']) {
                payload.sourceType = snappedType;
            } else {
                payload.targetType = snappedType;
            }
            payload.snapped = true;
        },
        (socket) => {
            snappedType = (socket as OnshapeSocketData).btType;
        }
    );

    connection.addPreset(() =>
        new ClassicFlow<Schemes, any[]>({
            makeConnection(from, to, context) {
                const [source, target] = getSourceTarget(from, to) || [null, null];
                const { editor } = context;

                if (source == null || target == null) {
                    return;
                }

                const sourceNode = editor.getNode(source.nodeId);

                const targetNode = editor.getNode(target.nodeId);

                if (sourceNode == null || targetNode == null) {
                    return;
                }

                if (source && target) {
                    editor.addConnection(
                        new Connection(
                            sourceNode,
                            source.key as never,
                            wireEndColorKey(
                                sourceNode,
                                source.key as string,
                                'output',
                                (source as OnshapeSocketData).btType,
                            ),
                            targetNode,
                            target.key as never,
                            wireEndColorKey(
                                targetNode,
                                target.key as string,
                                'input',
                                (target as OnshapeSocketData).btType,
                            ),
                            styleSettings
                        )
                    );
                    return true;
                }
            }
        })
    );

    addCustomBackground(area);

    // #13 grouping v1: frames/scopes. The scopes plugin parents nodes into
    // frame nodes (`node.parent`, which OnshapeNode aliases to the serialized
    // `group`): drag a node onto a frame to group it, drag a frame to move
    // its contents with it, and it auto-fits the frame to its children. The
    // classic preset is its long-press-capture interaction.
    vueRender.addPreset(editorContextMenuPreset());

    // #8: canvas context menu ("Add node") listing the same catalog as the
    // palette, grouped by category, plus the clipboard actions. The plugin's
    // factory adds the node at the pointer, so placement is at the cursor.
    // Every row (action, category, leaf) carries a sprite icon; action rows
    // show the live binding from editorSettings as a keycap chip.
    const menuGroups = groupByCategory(nodeableEntries(defaultCatalog.entries));
    const contextMenu = new ContextMenuPlugin<Schemes>({
        items: (context) =>
            buildEditorContextMenuList(
                context === "root" ? "root" : (context as OnshapeNode),
                menuGroups,
                {
                    copy: (node) => { copySelection(node); },
                    paste: () => { void pasteClipboard(); },
                    remove: async (node) => {
                        if (node != null && !selectedEditorNodes().some((selected) => selected.id === node.id)) {
                            await selectNode(node.id);
                        }
                        await deleteSelectedNodes();
                    },
                    createNode: (entry) => async () => {
                        const pending = takePendingDragCreate();
                        const node = await addNodeFromCatalog(entry, pending?.graphPos);
                        if (node != null && pending != null) {
                            await autoConnectDragCreatedNode(pending, node);
                        }
                    },
                    // Canvas layout aids (owner 2026-12-15): organize +
                    // collapse selection. Closures run at menu-click time,
                    // after editorBase finished defining them below.
                    organizeGraph: () => organizeGraph(),
                    frameSelection: async () => { await createFrameFromSelection(); },
                    groupSelection: async () => { await createGroupFromSelection(); },
                    // Per-graph studios (2026-12-15): picker over the
                    // document's studios (+ New). Graph move rebinds the
                    // identity; group move only stamps the node's studioEid
                    // (absent = graph's studio, the default).
                    moveGraphToStudio: async () => {
                        if (typeof app?.listFeatureStudios !== 'function' || typeof app?.moveActiveGraphToStudio !== 'function') return;
                        const studios: { id: string; name: string }[] = await app.listFeatureStudios();
                        const currentEid: string | undefined = app.activeGraphIdentity?.featureStudioElementId;
                        const options = [
                            ...studios.filter((s) => s.id !== currentEid).map((s) => ({ value: s.id, label: s.name })),
                            { value: '__new__', label: 'New studio…' },
                        ];
                        const pick = await chooseOption({
                            title: 'Move graph to studio',
                            body: 'The graph writes to the chosen studio on next Upload. The current studio is left untouched.',
                            options,
                        });
                        if (pick == null) return;
                        await app.moveActiveGraphToStudio(pick);
                    },
                    moveGroupToStudio: async (node) => {
                        if (!(node instanceof GroupNode)) return;
                        if (typeof app?.listFeatureStudios !== 'function') return;
                        const studios: { id: string; name: string }[] = await app.listFeatureStudios();
                        const options = [
                            { value: '', label: 'Same as graph (default)' },
                            ...studios.map((s) => ({ value: s.id, label: s.name })),
                            { value: '__new__', label: 'New studio…' },
                        ];
                        const pick = await chooseOption({
                            title: 'Move group to studio',
                            body: 'This group\'s generated function is written to the chosen studio. Default: the graph\'s own studio.',
                            options,
                        });
                        if (pick == null) return;
                        if (pick === '__new__') {
                            if (typeof app.createNamedFeatureStudio !== 'function') return;
                            const created: string | undefined = await app.createNamedFeatureStudio(`${node.getTitle()} studio`);
                            if (created === undefined) return;
                            node.studioEid = created;
                        } else {
                            node.studioEid = pick === '' ? undefined : pick;
                        }
                        app.reportMessage?.(
                            node.studioEid === undefined
                                ? `Group "${node.getTitle()}" moved to the graph's studio (default).`
                                : `Group "${node.getTitle()}" moved to Feature Studio ${node.studioEid}.`,
                            'info',
                            'editor',
                        );
                    },
                },
                editorSettings.getBindings(),
            ),
    });
    area.use(contextMenu);

    // Padding matches createFrameFromSelection (16px uniform) so the
    // scopes plugin's own refits (drag, remove) agree with the initial
    // measured fit instead of jumping to the plugin's 40/20 defaults.
    const scopes = new ScopesPlugin<Schemes>({
        padding: () => ({ top: FRAME_PADDING + FRAME_HEADER_HEIGHT, left: FRAME_PADDING, right: FRAME_PADDING, bottom: FRAME_PADDING }),
    });
    scopes.addPreset(ScopesPresets.classic.setup());

    editor.use(area);
    area.use(connection);
    area.use(vueRender);
    area.use(scopes);
    area.area.setZoomHandler(new Zoom(0.001) as any);

    // #13: the scopes plugin's own ordering moves a picked element to the
    // top of the holder, which would put a picked frame over its children
    // and over the connections. This pipe is registered after the plugin's,
    // so it runs after it and re-pins every frame element to its paint
    // layer — directly after the canvas background, at z-index -6 (below
    // the connection SVGs at -5, above the background at -10; see
    // frame-layout.ts). The order keeper (below) stacks regular nodes
    // (z-index auto/0, DOM last) on top of it.
    area.addPipe((context) => {
        const signal = context as { type?: string };
        if (signal.type === 'nodepicked' || signal.type === 'nodecreated') {
            const holder = area.area.content.holder;
            for (const node of editor.getNodes()) {
                if (!(node instanceof FrameNode)) {
                    continue;
                }
                const view = area.nodeViews.get(node.id);
                if (view != null && view.element.parentNode === holder) {
                    pinFrameElement(holder, view.element);
                }
            }
        }
        return context;
    });

    area.addPipe(context => {
        if (context.type === 'zoom' || context.type === 'zoomed') {
        }
        return context;
    })
    AreaExtensions.restrictor(area, {
        scaling: () => {
            return ({ min: 0.1, max: 2 })
        }
    });
    snapGrid(area, {
        size: () => editorSettings.getPreferences().snapGridSize,
        dynamic: true,
        allowed: () => {
            const prefs = editorSettings.getPreferences();
            return prefs.snapEnabled && checkKey(modifierCheckKey(prefs.snapModifier));
        }
    });

    area.addPipe(context => {
        if (context.type === 'nodetranslate' &&
            (ResizeController.isResizeActive() || TranslateLock.isLocked())) { return; }
        if (context.type === 'zoom' && context.data.source === 'dblclick') { return; }
        return context
    });

    TranslateLock.invert();

    const pendingInputRemovals = new Set<string>();
    editor.addPipe(context => {
        if (context.type === 'nodecreate') {
            const node = context.data;
            node.updateCallback = () => {
                area.update('node', node.id);
            }
            node['area'] = area;
            // A math node's return type can change after it is wired (upstream
            // connection or a source edit); retype its consumers then, so the
            // direction/order the wires were drawn in does not matter.
            if (node instanceof MathExpressionNode) {
                node.onReturnTypeChanged = (changed) => {
                    // The return socket's value type may have just changed
                    // (a source edit, or an upstream binding retype). Wire
                    // colour is carried in the connection payload from snap
                    // time, so push the fresh key into the live connections
                    // and re-render them; otherwise the wire keeps the
                    // pre-retype colour (or the `return` fallback teal) while
                    // the socket dot follows the new type.
                    const returnSocket = changed.outputs?.['return']?.socket as OnshapeSocket | undefined;
                    if (returnSocket != null) {
                        const key = connectionColorKey(returnSocket.valueType, 'return');
                        for (const connection of editor.getConnections()) {
                            if (connection.source !== changed.id || connection.sourceOutput !== 'return') {
                                continue;
                            }
                            connection.sourceType = key;
                            try {
                                // Rete re-renders the connection view when asked
                                // by kind+id; guarded so a rete change can never
                                // take the editor down with it.
                                void area.update('connection', connection.id);
                            } catch (error) {
                                console.warn('[math-wire-color] could not re-render connection after retype', error);
                            }
                        }
                    }
                    propagateMathReturnType(editor, changed);
                };
                // Editing a source can drop a variable whose input is wired.
                // The socket must not vanish before its wire does, or the
                // saved graph names an input the node no longer has. Defer the
                // socket removal until the wire is gone, then drop the socket
                // (and its binding, via the connectionremove pipe).
                node.onBeforeInputRemoved = (changed, name) => {
                    const key = `${changed.id}:${name}`;
                    const connections = editor
                        .getConnections()
                        .filter((connection) => connection.target === changed.id && connection.targetInput === name);
                    if (connections.length === 0) return false;
                    if (!pendingInputRemovals.has(key)) {
                        pendingInputRemovals.add(key);
                        void (async () => {
                            try {
                                for (const connection of connections) {
                                    if (editor.getConnections().some((item) => item.id === connection.id)) {
                                        await editor.removeConnection(connection.id);
                                    }
                                }
                                if (
                                    changed.inputs[name] != null &&
                                    !changed.getSourceVariables().includes(name)
                                ) {
                                    changed.removeInput(name);
                                    changed.update();
                                }
                            } finally {
                                pendingInputRemovals.delete(key);
                            }
                        })();
                    }
                    return true;
                };
            }
        } else if (context.type === 'connectioncreate') {
            const data = context.data;

            if (data.source === data.target) {
                return;
            }

            const connectionIO = getConnectionIO(editor, data);
            if (connectionIO == undefined) return;
            const { source, target, output, input } = connectionIO

            // Typed-socket refusal (issue #9): a connection whose value
            // types have no coercion rule is refused here — returning
            // `undefined` cancels rete's `connectioncreate`, so
            // `editor.addConnection` returns false and nothing is wired.
            // The reason names both types.
            const sourceSocket = output.socket as OnshapeSocket | undefined;
            const targetSocket = input.socket as OnshapeSocket | undefined;
            if (
                sourceSocket != null &&
                targetSocket != null &&
                typeof sourceSocket.incompatibilityReason === 'function'
            ) {
                const reason = sourceSocket.incompatibilityReason(targetSocket);
                if (reason != null) {
                    console.warn(reason);
                    return;
                }
            }

            // Type propagation for math nodes: the first producer's socket
            // type becomes the variable's binding, so `x * 2` with a quantity
            // producer returns a quantity. The fallback supplies the type of
            // the connection being created, which the editor has not recorded
            // yet; a later producer must not override the first one.
            if (target instanceof MathExpressionNode) {
                const sourceType = (output.socket as OnshapeSocket | undefined)?.valueType;
                syncMathInputType(editor, target.id, data.targetInput, { fallback: sourceType });
            }

            source.addConnection(output, input);
            target.addConnection(input, output);

            if (target instanceof OnshapeNode) {
                (target as OnshapeNode).updateVisibilities();
            }
            if (target instanceof MathExpressionNode) {
                target.update();
            }
        } else if (context.type === 'connectionremove') {
            const connectionIO = getConnectionIO(editor, context.data);
            if (connectionIO == undefined) return;
            const { source, target, output, input } = connectionIO

            source.removeConnection(output, input);
            target.removeConnection(input, output);

            if (target instanceof CustomFeatureNode) {
                (target as CustomFeatureNode).updateVisibilities();
            }
            // A math variable follows its first remaining producer; when the
            // last one goes away it reverts to untyped. The connection being
            // removed is still in `editor.getConnections()` inside this pipe,
            // so exclude it explicitly.
            if (target instanceof MathExpressionNode) {
                syncMathInputType(editor, target.id, context.data.targetInput, {
                    ignoreConnectionId: context.data.id,
                });
                target.update();
            }
        }
        return context;
    });

    document.addEventListener('dragstart', ((e: DragEvent) => {
        e.preventDefault();
        e.stopImmediatePropagation();
    }), {
        capture: true
    });

    const selector = new FixSelector();

    // Selected node's incident connections paint above other connections
    // (z-index -4 vs -5, still below nodes at 0 — see connection-raise.ts).
    // The views read the shared `selectedNodeIds` ref reactively, so the
    // only sync needed is publishing the selector's ids on every mutation.
    // `selectableNodes` mutates selection through `selector.add` (pick /
    // accumulate) and `selector.unselectAll` (background-click deselect);
    // wrapping those two instance methods sees every selection change,
    // including deselection back to empty, which emits no pipe signal.
    const connectionRaiseHooks = {
        getSelectedIds: () => Array.from(selector.entities.values())
            .filter((entity) => entity.label === 'node')
            .map((entity) => entity.id),
    };
    installConnectionRaise(area, connectionRaiseHooks);
    const syncRaise = (): void => syncConnectionRaise(connectionRaiseHooks);
    const originalSelectorAdd = selector.add.bind(selector);
    selector.add = async (...args: Parameters<typeof selector.add>): Promise<void> => {
        await originalSelectorAdd(...args);
        syncRaise();
    };
    const originalSelectorRemove = selector.remove.bind(selector);
    selector.remove = async (...args: Parameters<typeof selector.remove>): Promise<void> => {
        await originalSelectorRemove(...args);
        syncRaise();
    };
    const originalSelectorUnselectAll = selector.unselectAll.bind(selector);
    selector.unselectAll = async (): Promise<void> => {
        await originalSelectorUnselectAll();
        syncRaise();
    };

    const selectable = AreaExtensions.selectableNodes(area, selector, {
        accumulating: {
            // Ctrl/Cmd are additive in addition to the configured modifier
            // (Shift by default) — see selection-modifiers.ts. Background
            // click deselection is rete's `unselectAll` and is unaffected.
            active: () => {
                return isAccumulateHeld(checkKey, editorSettings.getPreferences().accumulateModifier);
            }
        }
    });

    // The node paint order (#27, DR-007) is owned here, by the canvas: one
    // explicit list of node ids, applied with `area.area.content.reorder`.
    // Do NOT also install `AreaExtensions.simpleNodesOrder` — it listens to
    // `nodepicked` and reorders the DOM itself, which would make it a second
    // owner of the order this app persists as `nodeOrder`.
    const nodeOrder = installNodeOrder(area, {
        getSelectedIds: connectionRaiseHooks.getSelectedIds,
        // #13: frames are excluded from the paint order entirely — the
        // pinning pipe above keeps their elements behind their children.
        isExcluded: (id) => editor.getNodes().find((node) => node.id === id) instanceof FrameNode,
    });

    // Frame sizing: the scopes plugin fits a frame from model
    // width/height, which go stale when rendered content grows (expanded
    // Definition/parameters overflow the fixed-height node box). Sync the
    // model from the rendered view and re-fit the parent frame on change.
    installFrameSizeSync({
        area: area as never,
        editor: editor as never,
        scopes: scopes as never,
        isFrame: (id) => editor.getNodes().find((node) => node.id === id) instanceof FrameNode,
        isCollapsedFrame: (id) => {
            const node = editor.getNode(id);
            return node instanceof FrameNode && node.collapsed;
        },
    });

    // Frame collapsing (owner ask 2026-12-14): hide/show descendants and
    // shrink the frame to its member stack. Wired per frame on creation
    // so deserialized collapsed frames apply as soon as views exist.
    const applyFrameCollapse = (frame: FrameNode): void => {
        const descendants = frameDescendantIds(editor.getNodes(), frame.id);
        const hidden = new Set(descendants);
        const display = frame.collapsed ? "none" : "";
        for (const id of descendants) {
            const element = area.nodeViews.get(id)?.element as HTMLElement | undefined;
            if (element != null) element.style.display = display;
        }
        for (const connection of editor.getConnections()) {
            if (hidden.has(connection.source) || hidden.has(connection.target)) {
                const element = (area as unknown as { connectionViews: Map<string, { element: HTMLElement }> })
                    .connectionViews.get(connection.id)?.element;
                if (element != null) element.style.display = display;
            }
        }
        frame.collapsedMembers = descendants
            .map((id) => editor.getNode(id))
            .filter((node) => node != null && !(node instanceof FrameNode))
            .map((node) => {
                const candidate = node as unknown as { label?: unknown; title?: unknown; type?: unknown; functionName?: unknown; utilityId?: unknown };
                const text = [candidate.title, candidate.functionName, candidate.label, candidate.utilityId, candidate.type]
                    .find((v): v is string => typeof v === 'string' && v.trim() !== '' && v !== 'node');
                return text ?? (node as { id: string }).id;
            });
        if (frame.collapsed) {
            const size = collapsedFrameSize(frame.collapsedMembers.length);
            frame.width = size.width;
            frame.height = size.height;
        }
        frame.update();
        if (!frame.collapsed) {
            void scopes.update(frame.id);
        }
    };
    const wireFrameCollapse = (frame: FrameNode): void => {
        frame.onCollapsedChanged = () => applyFrameCollapse(frame);
        if (frame.collapsed) {
            // Views may not exist yet on the creation tick; apply after paint.
            const apply = (): void => applyFrameCollapse(frame);
            if (typeof requestAnimationFrame === "function") {
                requestAnimationFrame(() => requestAnimationFrame(apply));
            } else {
                void Promise.resolve().then(apply);
            }
        }
    };
    area.addPipe((context) => {
        const signal = context as { type?: string; data?: { id?: string } };
        if (signal.type === "nodecreated" && signal.data?.id != null) {
            const node = editor.getNode(signal.data.id);
            if (node instanceof FrameNode) wireFrameCollapse(node);
        }
        return context;
    });
    for (const node of editor.getNodes()) {
        if (node instanceof FrameNode) wireFrameCollapse(node);
    }


    // DataflowEngine listens for `nodecreated`, so it must be installed before
    // the editor gets any nodes (createEditor adds them after editorBase returns).
    const engine = new DataflowEngine<Schemes>();
    editor.use(engine);

    const buildStudio: () => Promise<string | undefined> = async () => generateFeatureStudioSource(editor, engine, { autoIds: editorSettings.getPreferences().autoIds });
    const describeStudio = (): GeneratedFeatureDescription => describeGeneratedFeature(editor.getNodes());

    /**
     * #30: select a node by id, replacing the current selection. The design
     * check surface's "Locate" action uses this. Unknown ids are ignored.
     */
    const selectNode = async (id: string): Promise<void> => {
        const node = editor.getNode(id);
        if (node == null) {
            return;
        }
        // Route through `selectableNodes`, as a canvas click does: it registers
        // the entity wrapper whose unselect/translate callbacks keep
        // `selected` and the selector in sync. `selector.add(node)` directly
        // would store the bare node, which has no `unselect()` — the next
        // unselectAll then throws.
        await selectable.select(node.id, false);
    };

    /** Nodes currently selected through the canvas's real selector. */
    const selectedEditorNodes = (): OnshapeNode[] => {
        const ids = Array.from(selector.entities.values())
            .filter((entity) => entity.label === "node")
            .map((entity) => entity.id);
        return ids
            .map((id) => editor.getNodes().find((node) => node.id === id))
            .filter((node): node is OnshapeNode => node != null);
    };

    // #82: editor clipboard. In-memory only (the browser clipboard cannot
    // carry live feature specs), scoped to this editor instance. `pasteCount`
    // makes repeated pastes cascade at +24px instead of stacking exactly.
    let clipboardSnapshot: ClipboardSnapshot | null = null;
    let clipboardPasteCount = 0;

    const clipboardPositionOf = (id: string): { x: number; y: number } | null => {
        const view = area.nodeViews.get(id);
        return view != null ? { ...view.position } : null;
    };

    /**
     * Copy the selection (or just `fallbackNode` when it is not selected, as
     * when a node is right-clicked). Frames and boundary cards are skipped by
     * the clipboard itself. Returns the number of copied nodes.
     */
    const copySelection = (fallbackNode?: OnshapeNode): number => {
        const selected = selectedEditorNodes();
        const nodes = fallbackNode != null && !selected.some((node) => node.id === fallbackNode.id)
            ? [fallbackNode]
            : selected;
        const snapshot = captureClipboard(
            nodes,
            editor.getConnections(),
            clipboardPositionOf,
        );
        if (snapshot == null) {
            return 0;
        }
        clipboardSnapshot = snapshot;
        clipboardPasteCount = 0;
        return snapshot.entries.length;
    };

    /**
     * Paste the clipboard with fresh ids, +24px per paste, internal wires
     * remapped, and the pasted nodes left selected.
     */
    const pasteClipboard = async (): Promise<number> => {
        if (clipboardSnapshot == null) {
            return 0;
        }
        const offset = 24 * (clipboardPasteCount + 1);
        const plan = planPaste(clipboardSnapshot, { x: offset, y: offset }, () => getUID());
        const clones = new Map<string, OnshapeNode>();
        for (const item of plan.nodes) {
            let clone: OnshapeNode;
            try {
                clone = restoreClipboardNode(item.entry, item.id, (id) => groupDefinitions.get(id));
            } catch (error) {
                console.warn("Clipboard paste skipped a node:", error);
                continue;
            }
            await editor.addNode(clone);
            await area.translate(clone.id, item.position);
            clones.set(clone.id, clone);
        }
        if (clones.size === 0) {
            return 0;
        }
        for (const wire of plan.wires) {
            const source = clones.get(wire.source);
            const target = clones.get(wire.target);
            if (source == null || target == null) continue;
            const output = source.outputs[wire.sourceOutput];
            const input = target.inputs[wire.targetInput];
            if (output == null || input == null) continue;
            await editor.addConnection(
                new Connection(
                    source,
                    wire.sourceOutput,
                    wireEndColorKey(source, wire.sourceOutput, 'output', output.socket.name),
                    target,
                    wire.targetInput,
                    wireEndColorKey(target, wire.targetInput, 'input', input.socket.name),
                    styleSettings,
                ),
            );
        }
        clipboardPasteCount++;

        // Leave the pasted nodes selected so a second Ctrl+V is obviously a
        // copy of what is now highlighted.
        const pasted = [...clones.values()];
        for (let index = 0; index < pasted.length; index++) {
            await selectable.select(pasted[index].id, index > 0);
        }
        await settleConnections();
        return clones.size;
    };

    /** Fit-on-open readability floor: never zoom out below this to fit. */
    const MIN_FIT_ZOOM = 0.5;

    const fitView = async (): Promise<void> => {
        const nodes = editor.getNodes();
        if (nodes.length === 0) return;
        // Vue renders node views asynchronously; with the lazy devEditor
        // chunk (#98) the first fit can measure unrendered nodes and the
        // camera ends up fitted to stale bounds (wires then sit a fixed
        // offset from their sockets). Let two frames land first.
        await waitForPaintFrames();
        await AreaExtensions.zoomAt(area, nodes);
        // Readability floor (owner 2026-12-15, "some of that ui looks
        // kinda bad"): fitting a wide graph (e.g. My Graph, ~2400 units
        // across an ~800px panel) zoomed to 0.33, where port labels and
        // help buttons were illegible. Never fit below 50% — re-centre
        // the bounds at the floor zoom (same math as zoomAt: set the
        // translation so bounds centre sits at viewport centre, then
        // zoom with zero offset) and overflow slightly instead.
        const k = area.area.transform.k;
        if (Number.isFinite(k) && k > 0 && k < MIN_FIT_ZOOM) {
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const node of nodes) {
                const view = area.nodeViews.get(node.id);
                if (view == null) continue;
                const w = node.width ?? view.element.clientWidth;
                const h = node.height ?? view.element.clientHeight;
                minX = Math.min(minX, view.position.x);
                minY = Math.min(minY, view.position.y);
                maxX = Math.max(maxX, view.position.x + w);
                maxY = Math.max(maxY, view.position.y + h);
            }
            if (Number.isFinite(minX)) {
                const cx = (minX + maxX) / 2;
                const cy = (minY + maxY) / 2;
                const w = container.clientWidth;
                const h = container.clientHeight;
                area.area.transform.x = w / 2 - cx * MIN_FIT_ZOOM;
                area.area.transform.y = h / 2 - cy * MIN_FIT_ZOOM;
                await area.area.zoom(MIN_FIT_ZOOM, 0, 0);
            }
        }
        await settleConnections();
    };

    const deleteSelectedNodes = async (): Promise<number> => {
        const ids = Array.from(selector.entities.values())
            .filter((entity) => entity.label === 'node')
            .map((entity) => entity.id);
        const selectedNodes = ids
            .map((id) => editor.getNodes().find((node) => node.id === id))
            .filter((node): node is OnshapeNode => node != null);
        const selectedIds = new Set(selectedNodes.map((node) => node.id));

        // #13: the scopes plugin refuses to remove a frame that still has
        // children. Children that are not themselves being deleted are
        // ungrouped first; children that are, go first (below).
        for (const node of selectedNodes) {
            if (!(node instanceof FrameNode)) {
                continue;
            }
            for (const child of editor.getNodes()) {
                if (child.group === node.id && !selectedIds.has(child.id)) {
                    child.group = null;
                }
            }
        }

        let removed = 0;
        const ordered = [...selectedNodes].sort(
            (a, b) => Number(a instanceof FrameNode) - Number(b instanceof FrameNode)
        );
        // `NodeEditor.removeNode` only removes the node; a connection is a
        // separate model record. Without this, deleting a wired node leaves
        // dangling connections that serialize into an unloadable graph.
        for (const connection of [...editor.getConnections()]) {
            if (selectedIds.has(connection.source) || selectedIds.has(connection.target)) {
                await editor.removeConnection(connection.id);
            }
        }
        for (const node of ordered) {
            if (await editor.removeNode(node.id)) removed++;
        }
        return removed;
    };

    // #13 frame helpers --------------------------------------------------
    //
    // Frame collapsing reintroduced (owner ask 2026-12-14): toggling
    // flips the flag through `setCollapsed`, whose editor-wired hook
    // hides/shows descendants and resizes the frame to its member stack.

    const toggleFrameCollapsed = async (frameId: string): Promise<void> => {
        const frame = editor.getNodes().find((node) => node.id === frameId);
        if (!(frame instanceof FrameNode)) {
            return;
        }
        frame.setCollapsed(!frame.collapsed);
        frame.update();
    };

    /**
     * Automatic graph layout (owner ask 2026-12-14; frame-aware
     * 2026-12-16): longest-path columns over the connection DAG with
     * each top-level frame as one unit (collapsed frames stack as
     * blocks; expanded-frame members keep relative offsets), then
     * re-fit expanded frames (see `computeOrganizeLayoutWithFrames`).
     */
    const organizeGraph = async (): Promise<void> => {
        const nodes = editor.getNodes();
        for (const node of nodes) {
            syncNodeSize(node, area.nodeViews.get(node.id), areaZoom(area));
        }
        const layout = computeOrganizeLayoutWithFrames(
            nodes.map((node) => {
                const position = area.nodeViews.get(node.id)?.position ?? { x: 0, y: 0 };
                return {
                    id: node.id,
                    x: position.x,
                    y: position.y,
                    width: node.width,
                    height: node.height,
                    group: node.group ?? null,
                    isFrame: node instanceof FrameNode,
                };
            }),
            editor.getConnections().map((c) => ({ source: c.source, target: c.target })),
        );
        for (const node of nodes) {
            const target = layout.get(node.id);
            if (target != null) {
                await area.translate(node.id, target);
            }
        }
        for (const node of editor.getNodes()) {
            if (node instanceof FrameNode && !node.collapsed) {
                await scopes.update(node.id);
            }
        }
    };

    const createFrameFromSelection = async (): Promise<FrameNode | null> => {
        const selected = editor.getNodes().filter(
            (node) => node.selected && !(node instanceof FrameNode)
        );
        if (selected.length === 0) {
            return null;
        }

        // Measure the rendered views first: model width/height is stale
        // (220x150 default) until the node is laid out, and expanded
        // parameter content overflows the fixed-height box, so bounds
        // from the model come out ~20x80 / too short. Syncing the model
        // from the DOM also fixes the scopes plugin's later refits,
        // which read the same model fields.
        for (const node of selected) {
            syncNodeSize(node, area.nodeViews.get(node.id), areaZoom(area));
        }
        const boxes = selected.map((node) => {
            const position = area.nodeViews.get(node.id)?.position ?? { x: 0, y: 0 };
            return {
                left: position.x,
                top: position.y,
                right: position.x + node.width,
                bottom: position.y + node.height,
            };
        });
        const bounds = computeFrameBounds(boxes, FRAME_PADDING, FRAME_HEADER_HEIGHT);

        const frame = new FrameNode();
        frame.width = Math.max(frame.minWidth, bounds.width);
        frame.height = Math.max(80, bounds.height);
        await editor.addNode(frame);
        // The new element starts on top of the holder; pin it to its
        // paint layer behind its children and the connections (the
        // pinning pipe does this on later picks, but a fresh frame
        // needs it now).
        const holder = area.area.content.holder;
        const frameView = area.nodeViews.get(frame.id);
        if (frameView != null && frameView.element.parentNode === holder) {
            pinFrameElement(holder, frameView.element);
        }
        await area.translate(frame.id, { x: bounds.left, y: bounds.top });

        // Group after the frame exists and is positioned: the plugin's
        // validator requires the parent to be in the editor before a
        // grouped node is added, and assigning `group` is what the plugin
        // reads as `parent`.
        for (const node of selected) {
            node.group = frame.id;
        }
        // Re-fit through the scopes plugin (scopeupdated -> resizeParent)
        // so the frame's final size/position — and any parent frame's —
        // come from the same code path as drag-to-frame refits. The
        // measured bounds above already give the correct first paint.
        await scopes.update(frame.id);
        return frame;
    };

    const applyPreferences = (prefs: EditorPreferences): void => {
        applyCanvasPreferences(document, prefs);
    };
    applyPreferences(editorSettings.getPreferences());

    /**
     * #6: the open graph as one JSON document. Positions come from the
     * area plugin's node views (the canvas owns them); the paint order is
     * the canvas's, bottom-most first.
     */
    const serializeGraph = (): string => {
        const positions: Record<string, { x: number; y: number } | null> = {};
        for (const node of editor.getNodes()) {
            const view = area.nodeViews.get(node.id);
            positions[node.id] = view != null ? { ...view.position } : null;
        }
        return JSON.stringify(serializeEditorGraph(editor, positions, nodeOrder.getOrder()));
    };

    /**
     * #6: replace the editor's contents with a stored graph. The document
     * is fully validated before anything is removed, so a bad document
     * leaves the current graph untouched. Connections are added through
     * `editor.addConnection` so the `connectioncreate` pipe above teaches
     * the endpoints about each other — the serializer's `applyGraph`
     * helper does that explicitly because it is meant for headless
     * editors without the pipe, and doing both would register every
     * connection twice.
     */
    const loadGraph = async (reteJSON: string, resolveSpec: SpecResolver): Promise<{ nodes: number; warnings: string[] }> => {
        // Default to the cached spec resolver so headless/console callers
        // (QA harnesses, DevTools) can load a serialized graph without
        // threading a resolver through — the host Open flow passes its own.
        lastLoadResolver = resolveSpec ?? cachedSpecResolver;
        const resolveReference = (resolveSpec as (SpecResolver & {
            referenceFor?: (ref: FeatureSpecReference) => FeatureSpecReference | undefined;
        }) | undefined)?.referenceFor;
        const result = deserializeGraphText(reteJSON, {
            resolveSpec: resolveSpec ?? cachedSpecResolver,
            resolveReference,
        });
        if (result.ok === false) {
            throw new Error(result.error);
        }
        const graph = result.graph;
        // Connections are separate model records: removing nodes does not
        // remove them. Clear them first, or a load duplicates every wire
        // (old connection objects survive the node swap).
        for (const connection of [...editor.getConnections()]) {
            await editor.removeConnection(connection.id);
        }
        // #13: the scopes plugin refuses to remove a frame that still has
        // children, so existing non-frame nodes go first and frames last.
        for (const node of [...editor.getNodes()].sort(
            (a, b) => Number(a instanceof FrameNode) - Number(b instanceof FrameNode)
        )) {
            await editor.removeNode(node.id);
        }
        for (const node of graph.nodes) {
            await editor.addNode(node);
        }
        // Place nodes before creating their connections. rete-render-utils
        // snapshots socket centres when a connection is added; adding the
        // connections first left every restored wire at the node's
        // default/pre-translation position until a drag forced a re-render.
        for (const node of graph.nodes) {
            const position = graph.positions[node.id];
            if (position != null) {
                await area.translate(node.id, position);
            }
        }
        for (const connection of graph.connections) {
            await editor.addConnection(connection);
        }
        // The dataflow engine caches each node's output by id, and that
        // cache survives this wholesale node swap. Saved graphs reuse
        // sequential ids across documents (every fixture's plane/CustomFeature
        // can be id "1919…"), so the previous graph's cached output for a
        // colliding id was served for the new node — spring's plane()
        // "returned" a dice CustomFeature's {context, id} and its Build
        // failed validation (live 2026-12-15; fresh panel worked).
        engine.reset();
        await nodeOrder.setOrder(graph.nodeOrder);
        // Serialized sizes are model sizes and can be stale against the
        // rendered views; sync them and let the scopes plugin re-fit
        // every loaded frame before first paint settles.
        for (const node of editor.getNodes()) {
            syncNodeSize(node, area.nodeViews.get(node.id), areaZoom(area));
        }
        for (const node of editor.getNodes()) {
            if (node instanceof FrameNode) {
                await scopes.update(node.id);
            }
        }
        // Repaint every restored connection from settled socket geometry
        // (node sizes, expanded controls and fonts can change after
        // addConnection). recalcAll emits the per-socket updates that the
        // connection views listen to; without it a restored wire can stay
        // offset until a node drag re-renders it.
        if (typeof document !== "undefined") {
            await waitForPaintFrames();
            await connection.socketPositionWatcher.recalcAll();
        }
        // Old documents may carry collapsed frames; `FrameNode.fromJSON`
        // already normalized them to expanded, so descendants load visible.
        // #14: adopt the loaded definitions so instances can be re-placed
        // and entered without a reload.
        groupDefinitions.clear();
        for (const definition of graph.groupDefinitions) {
            groupDefinitions.set(definition.id, definition);
        }
        // Belt-and-braces: a document that somehow carried transient
        // boundary cards or other genuinely invalid nodes gets them pruned
        // (and logged) rather than left orphaned on the canvas. Validator
        // failures are NOT pruned here — they stay visible to the user.
        const sanitizeReport = await sanitizeGraph();
        const warnings = [
            ...graph.warnings,
            ...sanitizeReport.pruned.map(
                (p) => `Pruned invalid node "${p.type}" (id "${p.nodeId}") on load: ${p.reason}`,
            ),
        ];
        if (!historyApplying) {
            resetHistory();
            // #95: fit on open so the loaded graph is fully visible in the
            // (often narrow) extension panel. Undo/redo restores skip the
            // fit — the camera stays where the user left it.
            await fitView();
        }
        return {
            nodes: graph.nodes.filter((node) => !(node instanceof FrameNode)).length - sanitizeReport.pruned.length,
            warnings,
        };
    };

    // Snapshot history (usability plan P0 #1, 2026-12-13): structural
    // mutations (node/connection created/removed) record serialized
    // snapshots; undo/redo restore through the same loadGraph path.
    // Position-only changes are not recorded (a drag would flood the
    // stack) — undo restores the last structural snapshot wholesale.
    const HISTORY_LIMIT = 100;
    let historySnapshots: string[] = [];
    let historyIndex = -1;
    let historyApplying = false;
    // Restores must resolve specs exactly like the last real load did
    // (the app passes its live per-document resolver chain; the bare
    // cache resolver misses live-eid microversions — keyboard harness
    // caught chamfer failing to resolve on undo-restore).
    let lastLoadResolver: SpecResolver = cachedSpecResolver;
    let historyRecordPending = false;


    // Node error badges (usability plan P0 #2): attribute a Build failure
    // message to the node it names (bare 16-hex id in quotes, else unique
    // title at message start / in a title clause) and ring it in the
    // header. Cleared on the next successful build, on structural edits,
    // and on load (resetHistory path).
    const nodeErrorIds = new Set<string>();
    const clearNodeErrors = async (): Promise<void> => {
        for (const id of [...nodeErrorIds]) {
            const node = editor.getNode(id);
            if (node != null) {
                node.buildErrorMessage = null;
                await area.update("node", id);
            }
        }
        nodeErrorIds.clear();
    };

    const reportBuildError = async (message: string): Promise<string[]> => {
        await clearNodeErrors();
        const ids = attributeErrorToNodes(message, editor.getNodes());
        for (const id of ids) {
            const node = editor.getNode(id);
            if (node != null) {
                node.buildErrorMessage = message;
                nodeErrorIds.add(id);
                await area.update("node", id);
            }
        }
        return ids;
    };

    editor.addPipe((context) => {
        if (context.type === "nodecreated" || context.type === "noderemoved"
            || context.type === "connectioncreated" || context.type === "connectionremoved") {
            if (nodeErrorIds.size > 0) {
                void clearNodeErrors();
            }
        }
        return context;
    });

    const resetHistory = (): void => {
        if (nodeErrorIds.size > 0) {
            void clearNodeErrors();
        }
        try {
            historySnapshots = [serializeGraph()];
            historyIndex = 0;
        } catch {
            historySnapshots = [];
            historyIndex = -1;
        }
    };

    const recordHistory = (): void => {
        if (historyApplying || historyRecordPending) return;
        historyRecordPending = true;
        window.setTimeout(() => {
            historyRecordPending = false;
            if (historyApplying) return;
            let snap: string;
            try {
                snap = serializeGraph();
            } catch {
                return;
            }
            if (historySnapshots[historyIndex] === snap) return;
            historySnapshots.length = historyIndex + 1;
            historySnapshots.push(snap);
            if (historySnapshots.length > HISTORY_LIMIT) historySnapshots.shift();
            historyIndex = historySnapshots.length - 1;
        }, 0);
    };

    editor.addPipe((context) => {
        if (context.type === "nodecreated" || context.type === "noderemoved"
            || context.type === "connectioncreated" || context.type === "connectionremoved") {
            recordHistory();
        }
        return context;
    });

    // Wave 4a (nodelib P1-7a): palette-placed Auto Input binds on a normal
    // socket-to-socket wire too — a typed output wired into its "value"
    // input types the new parameter, then the typed wire is removed (the
    // parameter now flows out of the node's own output). Drag-drop binding
    // (bindAutoInput via pointer) is unchanged.
    editor.addPipe(async (context) => {
        if (context.type === "connectioncreated") {
            const conn = context.data as { id: string; source: string; sourceOutput: string; target: string; targetInput: string };
            const targetNode = editor.getNode(conn.target);
            if (targetNode instanceof AutoInputNode && conn.targetInput === AUTO_INPUT_VALUE_KEY && !targetNode.isBound()) {
                await bindAutoInput(
                    { nodeId: conn.source, key: conn.sourceOutput, side: "output" },
                    targetNode,
                    { rewireExisting: false },
                );
                await editor.removeConnection(conn.id).catch(() => undefined);
            }
        }
        return context;
    });

    const applyHistorySnapshot = async (snapshot: string): Promise<void> => {
        historyApplying = true;
        try {
            await loadGraph(snapshot, lastLoadResolver);
        } finally {
            historyApplying = false;
        }
    };

    const undo = async (): Promise<boolean> => {
        if (historyApplying || historyIndex <= 0) return false;
        historyIndex--;
        await applyHistorySnapshot(historySnapshots[historyIndex]);
        return true;
    };

    const redo = async (): Promise<boolean> => {
        if (historyApplying || historyIndex >= historySnapshots.length - 1) return false;
        historyIndex++;
        await applyHistorySnapshot(historySnapshots[historyIndex]);
        return true;
    };


    /**
     * Prune genuinely invalid/orphaned nodes from the live editor and log
     * the result through the app build log (console fallback headless).
     * In-group-edit state comes from the group controller, so boundary
     * cards are never pruned while a group is being edited.
     */
    const sanitizeGraph = async (): Promise<SanitizeReport> => {
        const log = (entry: { severity: "info" | "warning" | "error"; message: string; nodeId?: string }): void => {
            const buildLog = (app as { log?: { add: (e: unknown) => void } } | null | undefined)?.log;
            if (buildLog != null) {
                buildLog.add({ severity: entry.severity, source: "editor", message: entry.message, nodeId: entry.nodeId });
            } else {
                console.warn(`[graph-sanitize] ${entry.message}`);
            }
        };
        return pruneInvalidNodes(editor, { inGroupEdit: groupController.depth > 0 }, log);
    };

    // #14 grouping v2: definitions, instances, editing mode, mute -------

    /** Known group definitions (loaded, or created from the selection). */
    const groupDefinitions = new Map<string, GroupDefinition>();
    let groupCounter = 0;

    const canvasPositions = (): Record<string, { x: number; y: number } | null> => {
        const positions: Record<string, { x: number; y: number } | null> = {};
        for (const node of editor.getNodes()) {
            const view = area.nodeViews.get(node.id);
            positions[node.id] = view != null ? { ...view.position } : null;
        }
        return positions;
    };

    /**
     * CustomFeature serialization stores only a spec reference. A group
     * snapshot/restore removes and re-adds those nodes, so carry the actual
     * specs alongside the snapshot; otherwise loadGraph cannot rebuild them
     * and exiting a group wipes the outer graph.
     */
    const collectSpecs = (): Record<string, unknown> => {
        const specs: Record<string, unknown> = {};
        const add = (node: OnshapeNode): void => {
            if (!(node instanceof CustomFeatureNode)) return;
            const spec = node.getFeatureSpec();
            const key = typeof spec?.featureType === 'string' ? spec.featureType : null;
            if (key != null) specs[key] = spec;
        };
        for (const node of editor.getNodes()) add(node);
        for (const definition of groupDefinitions.values()) {
            for (const node of definition.nodes) add(node);
        }
        return specs;
    };

    let boundaryChangedCb: (() => void) | null = null;
    const settleConnections = async (): Promise<void> => {
        if (typeof document === "undefined") return;
        await waitForPaintFrames();
        await connection.socketPositionWatcher.recalcAll();
    };
    const groupController = new GroupEditorController(editor, {
        snapshot: () => ({ document: serializeGraph(), positions: canvasPositions(), specs: collectSpecs() }),
        restore: async (snap) => {
            await loadGraph(snap.document, (ref) => {
                const spec = snap.specs?.[ref.featureType];
                return spec as never;
            });
        },
        getPositions: () => canvasPositions(),
        setPositions: async (positions) => {
            for (const [id, position] of Object.entries(positions)) {
                if (position != null && editor.getNode(id) != null) {
                    await area.translate(id, position);
                }
            }
        },
        updateNode: async (nodeId) => {
            if (editor.getNode(nodeId) != null) {
                await area.update("node", nodeId);
            }
        },
        adoptDefinition: (definition) => {
            groupDefinitions.set(definition.id, definition);
        },
        settleConnections,
        onBoundaryChanged: () => boundaryChangedCb?.(),
    });

    const setGroupBoundaryChangedCallback = (cb: (() => void) | null): void => {
        boundaryChangedCb = cb;
    };

    const selectedInstanceId = (): string | undefined => {
        const selected = editor.getNodes().find((node) => node.selected && node instanceof GroupNode);
        return selected?.id;
    };

    const canToggleGroupEdit = (): boolean => {
        return groupController.depth > 0 || selectedInstanceId() != null;
    };

    const toggleGroupEdit = async (): Promise<string[]> => {
        await groupController.toggle(selectedInstanceId());
        await settleConnections();
        return groupController.breadcrumb();
    };

    const getGroupBreadcrumb = (): string[] => groupController.breadcrumb();

    /** Topbar breadcrumb: leave levels until `depth` remains (0 = top level). */
    const exitGroupTo = async (depth: number): Promise<string[]> => {
        await groupController.exitTo(depth);
        await settleConnections();
        return groupController.breadcrumb();
    };

    const getGroupBoundaryState = (): GroupBoundaryState | null => groupController.boundaryState();
    const isGroupBoundaryNode = (nodeId: string): boolean => groupController.isBoundaryNode(nodeId);
    const addGroupBoundarySocket = (direction: "input" | "output", nodeId: string, socketKey: string): Promise<boolean> =>
        groupController.addBoundarySocket(direction, nodeId, socketKey);
    const addGroupBoundarySocketAny = (direction: "input" | "output", label: string, valueType = "unknown"): Promise<boolean> =>
        groupController.addBoundarySocketAny(direction, label, valueType);
    const updateGroupBoundarySocket = (socketId: string, patch: GroupSocketPatch, direction?: "input" | "output"): Promise<boolean> =>
        groupController.updateBoundarySocket(socketId, patch, direction);
    const removeGroupBoundarySocket = (socketId: string, direction?: "input" | "output"): Promise<boolean> =>
        groupController.removeBoundarySocket(socketId, direction);
    const setGroupLoopSettings = (settings: { boundType: "count" | "array"; carried: string[] } | null): Promise<boolean> =>
        groupController.setLoopSettings(settings);

    const toggleMuteSelected = async (): Promise<number> => {
        const selected = editor.getNodes().filter((node) => node.selected && !(node instanceof FrameNode));
        for (const node of selected) {
            node.muted = !node.muted;
        }
        return selected.length;
    };

    const listGroupDefinitions = (): GroupDefinition[] => [...groupDefinitions.values()];

    const addGroupInstance = async (definitionId: string): Promise<GroupNode | null> => {
        const definition = groupDefinitions.get(definitionId);
        if (definition == null) {
            return null;
        }
        const instance = new GroupNode(definition);
        const placed = await placeNode(instance);
        return placed as GroupNode | null;
    };

    const createGroupFromSelection = async (): Promise<GroupNode | null> => {
        const selected = editor.getNodes().filter(
            (node) => node.selected && !(node instanceof FrameNode),
        );
        if (selected.length === 0) {
            return null;
        }
        assertGroupableSelection(selected);
        const memberIds = new Set(selected.map((node) => node.id));
        const allConnections = editor.getConnections().map((connection) => ({
            source: connection.source,
            sourceOutput: connection.sourceOutput,
            target: connection.target,
            targetInput: connection.targetInput,
        }));
        const { inputs, outputs } = extractBoundarySockets(memberIds, allConnections, (nodeId, socketKey, direction) => {
            const node = editor.getNode(nodeId);
            const side = direction === "input" ? node?.inputs : node?.outputs;
            return (side?.[socketKey]?.socket as { valueType?: { name: string } } | undefined)?.valueType?.name;
        });

        const definition = createGroupDefinition(`group-${++groupCounter}`, `Group ${groupCounter}`);
        definition.nodes = [...selected];
        definition.connections = allConnections.filter(
            (connection) => memberIds.has(connection.source) && memberIds.has(connection.target),
        );
        definition.inputs = inputs;
        definition.outputs = outputs;
        definition.positions = canvasPositions();
        // A group created from nodes inside one frame stays inside that frame;
        // removing the members otherwise leaves an empty frame that the scopes
        // plugin shrinks to its header. Mixed-parent selections stay unparented.
        const parentFrame = commonGroupParent(selected);
        // A fresh definition cannot be part of a cycle, but a member that
        // is an instance of a definition that (transitively) contains one
        // of the selected nodes would be — refuse rather than build it.
        const definitions = new Map(groupDefinitions);
        definitions.set(definition.id, definition);
        for (const member of selected) {
            if (member instanceof GroupNode && wouldCreateGroupCycle(definitions, definition.id, member.definitionId)) {
                return null;
            }
        }
        groupDefinitions.set(definition.id, definition);

        const instance = new GroupNode(definition);
        instance.group = parentFrame;
        // External connections are rewired to the instance's boundary
        // sockets; the members leave the editor (they live in the
        // definition until the group is entered).
        const external = allConnections.filter(
            (connection) => memberIds.has(connection.source) !== memberIds.has(connection.target),
        );
        // Detach the members from their frames before removal. rete-scopes
        // refuses to remove a parent node that still has children; and an
        // empty frame would otherwise collapse to its header. The instance
        // inherits the shared parent frame below.
        for (const node of selected) {
            node.group = null;
        }
        for (const connection of [...editor.getConnections()]) {
            if (memberIds.has(connection.source) || memberIds.has(connection.target)) {
                await editor.removeConnection(connection.id);
            }
        }
        for (const node of [...selected]) {
            await editor.removeNode(node.id);
        }
        await editor.addNode(instance);
        const memberPositions = selected
            .map((node) => area.nodeViews.get(node.id)?.position ?? definition.positions[node.id])
            .filter((position): position is { x: number; y: number } => position != null);
        const centroid = memberPositions.length > 0
            ? {
                x: memberPositions.reduce((sum, position) => sum + position.x, 0) / memberPositions.length,
                y: memberPositions.reduce((sum, position) => sum + position.y, 0) / memberPositions.length,
            }
            : viewportCentre();
        await area.translate(instance.id, centroid);
        for (const connection of external) {
            if (memberIds.has(connection.target)) {
                const socketId = `${connection.target}.${connection.targetInput}`;
                if (instance.inputs[socketId] == null) continue;
                const sourceNode = editor.getNode(connection.source);
                if (sourceNode == null) continue;
                const rewired = new Connection(
                    sourceNode,
                    connection.sourceOutput,
                    wireEndColorKey(
                        sourceNode,
                        connection.sourceOutput,
                        'output',
                        sourceNode.outputs[connection.sourceOutput]?.socket.name ?? connection.sourceOutput,
                    ),
                    instance,
                    socketId,
                    wireEndColorKey(instance, socketId, 'input', instance.inputs[socketId].socket.name),
                    styleSettings,
                );
                await editor.addConnection(rewired);
            } else {
                const socketId = `${connection.source}.${connection.sourceOutput}`;
                if (instance.outputs[socketId] == null) continue;
                const targetNode = editor.getNode(connection.target);
                if (targetNode == null) continue;
                const rewired = new Connection(
                    instance,
                    socketId,
                    wireEndColorKey(instance, socketId, 'output', instance.outputs[socketId].socket.name),
                    targetNode,
                    connection.targetInput,
                    wireEndColorKey(
                        targetNode,
                        connection.targetInput,
                        'input',
                        targetNode.inputs[connection.targetInput]?.socket.name ?? connection.targetInput,
                    ),
                    styleSettings,
                );
                await editor.addConnection(rewired);
            }
        }
        if (parentFrame != null) {
            // Re-fit the frame around the surviving group instance instead of
            // letting an empty scope collapse to its header.
            await scopes.update(parentFrame);
        }
        await settleConnections();
        return instance;
    };

    // #8: last pointer position on the canvas, for palette placement.
    let lastPointer: { x: number; y: number } | null = null;
    container.addEventListener('pointerdown', (e) => {
        const t = (area.area as unknown as { transform?: { x: number; y: number; k: number } }).transform;
        const k = t?.k ?? 1;
        lastPointer = { x: (e.clientX - container.getBoundingClientRect().left - (t?.x ?? 0)) / k, y: (e.clientY - container.getBoundingClientRect().top - (t?.y ?? 0)) / k };
    });

    // ---- Blender-style wire-drag gestures (owner ask 2026-12-12) ----
    // Dragging a socket link and releasing NOT on a socket: on empty canvas
    // the create menu opens at the cursor and the picked node auto-connects
    // to the dragged socket; on the Define Feature node an output drag
    // parameterizes the wire. The connection plugin still handles ordinary
    // socket-to-socket drags; we only observe pointerdown/pointerup and act
    // when the connection set is unchanged after the drop (no wire made).
    interface PendingWireDrag { nodeId: string; side: "input" | "output"; key: string }
    let wireDragCandidate: PendingWireDrag | null = null;
    let wireDragConnSnapshot: Set<string> | null = null;
    let pendingDragCreate: (PendingWireDrag & { graphPos: { x: number; y: number }; expires: number }) | null = null;

    const takePendingDragCreate = (): (PendingWireDrag & { graphPos: { x: number; y: number } }) | null => {
        const pending = pendingDragCreate;
        pendingDragCreate = null;
        if (pending == null || pending.expires < Date.now()) return null;
        return pending;
    };

    const pointerToGraph = (clientX: number, clientY: number): { x: number; y: number } => {
        const t = (area.area as unknown as { transform?: { x: number; y: number; k: number } }).transform;
        const k = t?.k ?? 1;
        const rect = container.getBoundingClientRect();
        return {
            x: (clientX - rect.left - (t?.x ?? 0)) / k,
            y: (clientY - rect.top - (t?.y ?? 0)) / k,
        };
    };

    const resolveSocketAtPoint = (clientX: number, clientY: number): SocketData | undefined => {
        const cache = (connection as unknown as { socketsCache?: Map<Element, SocketData> }).socketsCache;
        if (cache == null) return undefined;
        return findSocket(cache as unknown as WeakMap<Element, SocketData>, elementsFromPoint(clientX, clientY))?.socket;
    };

    const addWireBetween = async (
        sourceNode: OnshapeNode,
        sourceKey: string,
        targetNode: OnshapeNode,
        targetKey: string,
    ): Promise<void> => {
        await editor.addConnection(new Connection(
            sourceNode,
            sourceKey as never,
            wireEndColorKey(sourceNode, sourceKey, "output", sourceNode.outputs[sourceKey]?.socket.name ?? sourceKey),
            targetNode,
            targetKey as never,
            wireEndColorKey(targetNode, targetKey, "input", targetNode.inputs[targetKey]?.socket.name ?? targetKey),
            styleSettings,
        ));
    };


    /**
     * Bind a grey Auto Input node from a dragged wire (either direction):
     * create the feature parameter on the graph's single Define Feature
     * node, type/bind this node to it, and wire through. Refuses loudly
     * (graph unchanged) when the type cannot be a parameter, when the
     * node is already bound, or when there is not exactly one Define node.
     */
    const bindAutoInput = async (pending: PendingWireDrag, autoNode: AutoInputNode, options?: { rewireExisting?: boolean }): Promise<void> => {
        if (autoNode.isBound()) {
            notifyDragMessage(
                `"${autoNode.getTitle()}" is already bound to ${autoNode.getBoundParamKey()} — delete it to bind a different parameter.`,
            );
            return;
        }
        const sourceNode = editor.getNode(pending.nodeId);
        if (sourceNode == null) return;
        const socket = (pending.side === "output"
            ? sourceNode.outputs[pending.key]
            : sourceNode.inputs[pending.key])?.socket as OnshapeSocket | undefined;
        const kind = parameterKindForValueType(socket?.valueType);
        if (kind == null) {
            notifyDragMessage(
                `Cannot make a feature parameter from a ${socket?.valueType?.name ?? "unknown"} connection: ` +
                `parameters can only be quantity, boolean, string, query, or enum. ` +
                `Build values like this inside the feature from parameters instead.`,
            );
            return;
        }
        const defines = editor.getNodes().filter((n) => n instanceof DefineFeatureNode) as DefineFeatureNode[];
        if (defines.length !== 1) {
            notifyDragMessage(
                `Auto Input needs exactly one Define Feature node in this graph to hold the new parameter (found ${defines.length}). ` +
                `Add a Define Feature node first, then drag the connection onto Auto Input again.`,
            );
            return;
        }
        const defineNode = defines[0];
        const baseName = (pending.side === "output"
            ? pending.key.replace(/^definition\./, "")
            : pending.key) || "param";
        const paramKey = defineNode.addParameter(baseName, kind.valueType);
        if (paramKey == null) {
            notifyDragMessage(`Could not create parameter "${baseName}" on "${defineNode.getTitle()}".`);
            return;
        }
        if (kind.valueType === "Enum" && kind.enumName != null) {
            defineNode.setParameterEnumName(paramKey, kind.enumName);
        }
        await refreshDefineNode(defineNode);
        autoNode.bind(paramKey, socket?.valueType ?? parseValueType("unknown"));
        await area.update("node", autoNode.id);
        if (pending.side === "output") {
            // Wave 4a: bind-on-wire passes rewireExisting:false — the
            // triggering wire fed this node's own "value" input, so there
            // is no downstream consumer to rewire (the pipe removes it).
            if (options?.rewireExisting !== false) {
                const existing = editor.getConnections()
                    .filter((c) => c.source === pending.nodeId && c.sourceOutput === pending.key);
                if (existing.length === 1) {
                    const wire = existing[0];
                    const targetNode = editor.getNode(wire.target);
                    await editor.removeConnection(wire.id);
                    if (targetNode != null) {
                        await addWireBetween(autoNode, AUTO_INPUT_OUTPUT_KEY, targetNode, wire.targetInput);
                    }
                }
            }
        } else {
            await addWireBetween(autoNode, AUTO_INPUT_OUTPUT_KEY, sourceNode, pending.key);
        }
        notifyDragMessage(
            `Auto Input bound to new parameter "${baseName}" (${kind.valueType}) on "${defineNode.getTitle()}".`,
            "info",
        );
    };

    const autoConnectDragCreatedNode = async (
        pending: PendingWireDrag,
        node: OnshapeNode,
    ): Promise<void> => {
        const sourceNode = editor.getNode(pending.nodeId);
        if (sourceNode == null) return;
        if (node instanceof AutoInputNode) {
            await bindAutoInput(pending, node);
            return;
        }
        const asProbe = (socket: unknown): SocketProbe | undefined =>
            socket != null && typeof (socket as SocketProbe).isCompatibleWith === "function"
                ? (socket as SocketProbe)
                : undefined;
        if (pending.side === "output") {
            const from = asProbe(sourceNode.outputs[pending.key]?.socket);
            const key = firstCompatibleKey(
                Object.entries(node.inputs).map(([candidateKey, input]) => ({ key: candidateKey, socket: input.socket as unknown as SocketProbe })),
                from,
            );
            if (key != null) {
                await addWireBetween(sourceNode, pending.key, node, key);
                return;
            }
        } else {
            // Dragged FROM an input: the new node must FEED it. Compatibility
            // is directional (output -> input), so probe each new output
            // socket against the dragged input socket via a shim whose
            // isCompatibleWith(candidate) means candidate.canFeed(draggedInput).
            const draggedInput = asProbe(sourceNode.inputs[pending.key]?.socket);
            const key = draggedInput == null ? undefined : firstCompatibleKey(
                Object.entries(node.outputs).map(([candidateKey, output]) => ({ key: candidateKey, socket: output.socket as unknown as SocketProbe })),
                { isCompatibleWith: (candidate) => asProbe(candidate)?.isCompatibleWith(draggedInput) ?? false } as SocketProbe,
            );
            if (key != null) {
                await addWireBetween(node, key, sourceNode, pending.key);
                return;
            }
        }
        notifyDragMessage(
            `Created "${node.getTitle()}", but none of its ${pending.side === "output" ? "inputs are" : "outputs are"} type-compatible with the dragged ${pending.side} socket — wire it manually.`,
        );
    };

    const parameterizeDraggedWire = async (pending: PendingWireDrag, defineNode: DefineFeatureNode): Promise<void> => {
        const sourceNode = editor.getNode(pending.nodeId);
        const output = sourceNode?.outputs[pending.key] as unknown as { socket?: OnshapeSocket } | undefined;
        const socket = output?.socket;
        const kind = parameterKindForValueType(socket?.valueType);
        if (kind == null) {
            notifyDragMessage(
                `Cannot make a feature parameter from a ${socket?.valueType?.name ?? "unknown"} output: ` +
                `parameters can only be quantity, boolean, string, query, or enum. ` +
                `Build values like this inside the feature from parameters instead (e.g. vector()/transform() nodes fed by quantity parameters).`,
            );
            return;
        }
        const existing = editor.getConnections()
            .filter((c) => c.source === pending.nodeId && c.sourceOutput === pending.key);
        const baseName = pending.key.replace(/^definition\./, "") || "param";
        const paramKey = defineNode.addParameter(baseName, kind.valueType);
        if (paramKey == null) {
            notifyDragMessage(`Could not create parameter "${baseName}" on "${defineNode.getTitle()}".`);
            return;
        }
        if (kind.valueType === "Enum" && kind.enumName != null) {
            defineNode.setParameterEnumName(paramKey, kind.enumName);
        }
        await refreshDefineNode(defineNode);
        if (existing.length === 1) {
            const wire = existing[0];
            const targetNode = editor.getNode(wire.target);
            await editor.removeConnection(wire.id);
            if (targetNode != null) {
                await addWireBetween(defineNode, paramKey, targetNode, wire.targetInput);
            }
        }
        notifyDragMessage(
            `Created parameter "${baseName}" (${kind.valueType}) on "${defineNode.getTitle()}".`,
            "info",
        );
    };

    /** Resolve the painted node under a point (hit chain first, rect fallback). */
    const resolveNodeIdAtPoint = (clientX: number, clientY: number): string | undefined => {
        const probe = elementsFromPoint(clientX, clientY);
        const nodeEl = probe.find((el) => el instanceof HTMLElement && el.closest(".node") != null)
            ?.closest(".node") as HTMLElement | undefined;
        if (nodeEl != null) {
            for (const [id, view] of area.nodeViews.entries()) {
                const el = (view as unknown as { element?: HTMLElement }).element;
                if (el != null && (el === nodeEl || el.contains(nodeEl))) {
                    return id;
                }
            }
        }
        // Rect fallback: empty node-body areas are pointer-events:none
        // (only sockets/controls opt back in), so elementsFromPoint can
        // miss a node the user clearly dropped onto. Use the painted
        // node-view rects instead — later views paint on top. The view
        // wrapper is 0x0; the rendered node is its .node child.
        const entries = [...area.nodeViews.entries()].reverse();
        for (const [id, view] of entries) {
            const el = (view as unknown as { element?: HTMLElement }).element;
            if (el == null) continue;
            const rendered = el.querySelector?.(".node") ?? el;
            const r = rendered.getBoundingClientRect();
            if (clientX >= r.x && clientX <= r.x + r.width && clientY >= r.y && clientY <= r.y + r.height) {
                return id;
            }
        }
        return undefined;
    };

    // Drag-over highlighting (usability plan P0 #3): while a wire drag is
    // pending, ring the nodes a drop would act on (Define Feature for
    // parameterize, Auto Input for bind, group boundaries for placeholder
    // creation) so the gestures are discoverable instead of invisible.
    let dragHighlightedEl: HTMLElement | null = null;
    const clearDragHighlight = (): void => {
        dragHighlightedEl?.classList.remove("drag-drop-valid");
        dragHighlightedEl = null;
    };
    const updateDragHighlight = (clientX: number, clientY: number): void => {
        const pending = wireDragCandidate;
        if (pending == null) {
            clearDragHighlight();
            return;
        }
        const id = resolveNodeIdAtPoint(clientX, clientY);
        const node = id != null ? editor.getNode(id) : undefined;
        const valid = node != null && id !== pending.nodeId && (
            node instanceof AutoInputNode
            || (node instanceof DefineFeatureNode && pending.side === "output")
            || isGroupBoundaryNode(id)
        );
        if (!valid || id == null) {
            clearDragHighlight();
            return;
        }
        const view = area.nodeViews.get(id) as unknown as { element?: HTMLElement } | undefined;
        const el = (view?.element?.querySelector?.(".node") as HTMLElement | null | undefined) ?? view?.element ?? null;
        if (el === dragHighlightedEl) return;
        clearDragHighlight();
        el?.classList.add("drag-drop-valid");
        dragHighlightedEl = el;
    };

    const handleWireDrop = async (
        pending: PendingWireDrag,
        clientX: number,
        clientY: number,
        connSnapshot: Set<string> | null,
    ): Promise<void> => {
        const currentIds = new Set(editor.getConnections().map((c) => c.id));
        const unchanged = connSnapshot != null && currentIds.size === connSnapshot.size
            && [...currentIds].every((id) => connSnapshot.has(id));
        if (!unchanged) return; // plugin completed (or cancelled-by-rewire) a real wire
        const targetNodeId = resolveNodeIdAtPoint(clientX, clientY);
        if (targetNodeId != null && targetNodeId !== pending.nodeId) {
            const target = editor.getNode(targetNodeId);
            if (target instanceof AutoInputNode) {
                await bindAutoInput(pending, target);
            } else if (target instanceof DefineFeatureNode && pending.side === "output") {
                await parameterizeDraggedWire(pending, target);
            }
            return;
        }
        if (targetNodeId != null) return; // dropped back on its own node: cancel
        pendingDragCreate = {
            ...pending,
            graphPos: pointerToGraph(clientX, clientY),
            expires: Date.now() + 30_000,
        };
        const event = new MouseEvent("contextmenu", { clientX, clientY, bubbles: true, cancelable: true });
        await (area as unknown as { emit: (signal: unknown) => Promise<unknown> }).emit({
            type: "contextmenu",
            data: { event, context: "root" },
        });
    };

    container.addEventListener("pointermove", (e: PointerEvent) => {
        if (wireDragCandidate != null) {
            updateDragHighlight(e.clientX, e.clientY);
        }
    }, true);
    container.addEventListener("pointerdown", (e: PointerEvent) => {
        if (e.button !== 0) return;
        const socket = resolveSocketAtPoint(e.clientX, e.clientY);
        if (socket != null) {
            wireDragCandidate = { nodeId: socket.nodeId, side: socket.side, key: socket.key };
            wireDragConnSnapshot = new Set(editor.getConnections().map((c) => c.id));
        }
    }, true);
    window.addEventListener("pointerup", (e: PointerEvent) => {
        if (wireDragCandidate != null && !container.contains(e.target as Node)) {
            wireDragCandidate = null;
            wireDragConnSnapshot = null;
            clearDragHighlight();
        }
    }, true);
    container.addEventListener("pointerup", (e: PointerEvent) => {
        clearDragHighlight();
        if (e.button !== 0 || wireDragCandidate == null) return;
        const pending = wireDragCandidate;
        const snapshot = wireDragConnSnapshot;
        wireDragCandidate = null;
        wireDragConnSnapshot = null;
        const { clientX, clientY } = e;
        window.setTimeout(() => { void handleWireDrop(pending, clientX, clientY, snapshot); }, 0);
    }, true);

    /** #8: viewport centre in canvas coordinates (keyboard placement). */
    const viewportCentre = (): { x: number; y: number } => {
        const t = (area.area as unknown as { transform?: { x: number; y: number; k: number } }).transform;
        const k = t?.k ?? 1;
        return { x: (container.clientWidth / 2 - (t?.x ?? 0)) / k, y: (container.clientHeight / 2 - (t?.y ?? 0)) / k };
    };

    /** #73: place a node at the given / last-click / centre position, clamped into view. */
    const getTransform = (): { x: number; y: number; k: number } => {
        const t = (area.area as unknown as { transform?: { x: number; y: number; k: number } }).transform;
        return { x: t?.x ?? 0, y: t?.y ?? 0, k: t?.k ?? 1 };
    };

    /** Screen px at the bottom of the container covered by the Build Log / bottom bar. */
    const reservedBottomPx = (): number => {
        try {
            const containerRect = container.getBoundingClientRect();
            let reserved = 0;
            for (const selector of ['.log-panel', '#bottom-bar']) {
                const el = document.querySelector(selector);
                if (el != null) {
                    const rect = el.getBoundingClientRect();
                    reserved = Math.max(reserved, containerRect.bottom - rect.top);
                }
            }
            return Math.max(0, Math.min(reserved, containerRect.height * 0.6));
        } catch {
            return 0;
        }
    };

    const nextFrame = (): Promise<void> => Promise.race([
        new Promise<void>((resolve) => {
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => resolve());
            } else {
                setTimeout(resolve, 50);
            }
        }),
        // Occluded frames may never fire rAF (see waitForPaintFrames).
        new Promise<void>((resolve) => { setTimeout(resolve, 300); }),
    ]);

    const placeNode = async (node: OnshapeNode | null, position?: { x: number; y: number }): Promise<OnshapeNode | null> => {
        if (node == null) return null;
        let desired = position ?? lastPointer ?? viewportCentre();
        // A pointer-derived position in the bottom reserved strip would bury
        // the node under the Build Log: prefer the canvas centre instead.
        // Explicit positions are honoured unless clipped (clamped below).
        if (position == null) {
            const t = getTransform();
            const screenY = desired.y * t.k + t.y;
            if (screenY > container.clientHeight - reservedBottomPx()) {
                desired = viewportCentre();
            }
        }
        await editor.addNode(node);
        await area.translate(node.id, desired);
        // Measure the rendered node (expanded Definition included) before
        // clamping; the model size is the stale 220x150 default until synced.
        await nextFrame();
        syncNodeSize(node, area.nodeViews.get(node.id), areaZoom(area));
        await nextFrame();
        syncNodeSize(node, area.nodeViews.get(node.id), areaZoom(area));
        const clamped = clampNodePlacement({
            desired,
            size: { width: node.width, height: node.height },
            transform: getTransform(),
            containerRect: { width: container.clientWidth, height: container.clientHeight },
            reservedBottom: reservedBottomPx(),
            margin: 12,
        });
        if (Math.abs(clamped.x - desired.x) > 0.5 || Math.abs(clamped.y - desired.y) > 0.5) {
            await area.translate(node.id, clamped);
        }
        return node;
    };

    /** #8: create a catalog node and place it at the given / last-click / centre position. */
    const addNodeFromCatalog = async (entry: CatalogEntry, position?: { x: number; y: number }): Promise<OnshapeNode | null> =>
        placeNode(createNodeFromCatalogEntry(entry, cachedSpecResolver), position);

    /** #73: array/iteration nodes the catalog does not contain. */
    const addArrayNode = async (variant: ArrayNodeVariant, position?: { x: number; y: number }): Promise<OnshapeNode | null> =>
        placeNode(createArrayNode(variant), position);

    /** #73: a free-form math expression node. */
    const addMathExpressionNode = async (position?: { x: number; y: number }): Promise<OnshapeNode | null> =>
        placeNode(createMathExpressionNode(), position);

    /** #73: a curated utility node by id. */
    const addUtilityNode = async (utilityId: string, position?: { x: number; y: number }): Promise<OnshapeNode | null> =>
        placeNode(createUtilityNode(utilityId), position);

    /**
     * #16: debug-grid sources for the #15 harness. One statement block per
     * non-frame node (its own FeatureScript line) under a camelized unique
     * variable, and one selection per output socket. Expression/value nodes
     * contribute their hoisted `let` binding via the same line channel — the
     * harness tolerates nodes whose statements are not standalone; the grid
     * surfaces the server's attribution instead of guessing.
     */
    const debugSources = (): { nodes: DebugNodeSource[]; selections: DebugSelection[] } => {
        const nodes: DebugNodeSource[] = [];
        const selections: DebugSelection[] = [];
        const usedVariables = new Set<string>();
        for (const node of editor.getNodes()) {
            if (node instanceof FrameNode) continue;
            let variable = camelize(node.id).replace(/[^A-Za-z0-9_]/g, '_');
            if (variable === '' || /^[0-9]/.test(variable)) variable = `n${variable}`;
            const base = variable;
            let suffix = 1;
            while (usedVariables.has(variable)) variable = `${base}${suffix++}`;
            usedVariables.add(variable);
            let statements: string[] = [];
            try {
                const info = node.getFeatureScriptInfo({});
                if (typeof info?.line === 'string' && info.line.trim() !== '') statements = [info.line];
            } catch {
                statements = [];
            }
            nodes.push({ nodeId: node.id, variable, statements });
            for (const socket of Object.keys(node.outputs ?? {})) {
                selections.push({ nodeId: node.id, socket });
            }
        }
        return { nodes, selections };
    };

    const debugEvaluation = async (): Promise<DebugLinesResult | null> => {
        try {
            return await generateDebugEvaluation(editor, engine);
        } catch {
            return null;
        }
    };

    // ── Feature-signature editor (DefineFeatureNode parameters) ──────────
    /**
     * Remove every connection whose source or target socket no longer exists
     * (socket renamed away, removed, or never rebuilt). Called after a
     * DefineFeatureNode rebuild so no dangling wire survives.
     */
    const pruneDanglingConnections = async (): Promise<void> => {
        for (const connection of [...editor.getConnections()]) {
            const source = editor.getNode(connection.source);
            const target = editor.getNode(connection.target);
            const sourceGone = source == null || source.outputs?.[connection.sourceOutput] == null;
            const targetGone = target == null || target.inputs?.[connection.targetInput] == null;
            if (sourceGone || targetGone) {
                try {
                    await editor.removeConnection(connection.id);
                } catch {
                    // Already gone (concurrent prune); nothing to do.
                }
            }
        }
    };

    const resolveDefineNode = (nodeId?: string): DefineFeatureNode | null => {
        if (nodeId != null) {
            const node = editor.getNode(nodeId);
            return node instanceof DefineFeatureNode ? node : null;
        }
        for (const entity of Array.from(selector.entities.values())) {
            if (entity.label !== 'node') continue;
            const node = editor.getNode(entity.id);
            if (node instanceof DefineFeatureNode) return node;
        }
        for (const node of editor.getNodes()) {
            if (node instanceof DefineFeatureNode) return node;
        }
        return null;
    };

    const isDefineFeatureNode = (nodeId: string): boolean =>
        editor.getNode(nodeId) instanceof DefineFeatureNode;

    const getDefineFeatureState = (nodeId?: string): DefineFeatureState | null =>
        resolveDefineNode(nodeId)?.getDefineFeatureState() ?? null;

    /** After a parameter mutation: repaint the node + settle/prune wires. */
    const refreshDefineNode = async (node: DefineFeatureNode): Promise<void> => {
        await area.update("node", node.id);
        await settleConnections();
        await pruneDanglingConnections();
    };

    const setDefineFeatureName = async (name: string, nodeId?: string): Promise<boolean> => {
        const node = resolveDefineNode(nodeId);
        if (node == null || name.trim() === "") return false;
        node.setFeatureName(name);
        await refreshDefineNode(node);
        return true;
    };

    const addDefineFeatureParameter = async (name: string, valueType: string, nodeId?: string): Promise<boolean> => {
        const node = resolveDefineNode(nodeId);
        if (node == null) return false;
        const key = node.addParameter(name, valueType);
        if (key == null) return false;
        await refreshDefineNode(node);
        return true;
    };

    const updateDefineFeatureParameter = async (
        socketKey: string,
        patch: { name?: string; valueType?: string; enumName?: string; defaultValue?: string },
        nodeId?: string,
    ): Promise<boolean> => {
        const node = resolveDefineNode(nodeId);
        if (node == null) return false;
        const changed = node.updateParameter(socketKey, patch);
        if (!changed) return false;
        await refreshDefineNode(node);
        return true;
    };

    const removeDefineFeatureParameter = async (socketKey: string, nodeId?: string): Promise<boolean> => {
        const node = resolveDefineNode(nodeId);
        if (node == null) return false;
        const changed = node.removeParameter(socketKey);
        if (!changed) return false;
        await refreshDefineNode(node);
        return true;
    };

    return {
        editor,
        area,
        connection,
        nodeOrder,
        snapModifier: () => editorSettings.getPreferences().snapModifier,
        accumulateModifier: () => editorSettings.getPreferences().accumulateModifier,
        fitView,
        deleteSelectedNodes,
        copySelection,
        pasteClipboard,
        createFrameFromSelection,
        toggleFrameCollapsed,
        organizeGraph,
        toggleGroupEdit,
        exitGroupTo,
        getGroupBreadcrumb,
        canToggleGroupEdit,
        toggleMuteSelected,
        listGroupDefinitions,
        addGroupInstance,
        createGroupFromSelection,
        getGroupBoundaryState,
        isGroupBoundaryNode,
        addGroupBoundarySocket,
        addGroupBoundarySocketAny,
        updateGroupBoundarySocket,
        removeGroupBoundarySocket,
        setGroupLoopSettings,
        setGroupBoundaryChangedCallback,
        isDefineFeatureNode,
        getDefineFeatureState,
        setDefineFeatureName,
        addDefineFeatureParameter,
        updateDefineFeatureParameter,
        removeDefineFeatureParameter,
        applyPreferences,
        addNodeFromCatalog,
        addArrayNode,
        addMathExpressionNode,
        addUtilityNode,
        serializeGraph,
        loadGraph,
        undo,
        redo,
        reportBuildError,
        clearNodeErrors,
        sanitizeGraph,
        studioEvents: { build: buildStudio, describe: describeStudio },
        debugSources,
        debugEvaluation,
        selectNode
    }
}