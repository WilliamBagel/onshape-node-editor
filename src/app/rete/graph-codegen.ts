/**
 * FeatureScript generation for a node graph.
 *
 * The body of `generateFeatureStudioSource` is the code that used to live inline
 * in `editorBase`'s `buildStudio` closure. It was moved here verbatim (issue #5)
 * so that the graph serializer's round-trip test can diff generated source
 * without a DOM, and so the app and the test run the same generator.
 */
import { NodeEditor } from "rete";
import { DataflowEngine } from "rete-engine";
import { Schemes } from "./types";
import { ReteOnshapeNodeProcessor } from "./rete-onshape-nodeprocessor";
import { FeatureStudioGenerator } from "../onshape-utils/featurestudiogenerator";
import { TopLevelVariableDefintion, VariablePointer } from "./nodes/onshapenode";
import { assembleFeatureScriptInfo, PipelineNodeInfo } from "./pipelineinfo";
import { DefineFeatureNode, featureConstNameForTitle } from "./nodes/definefeaturenode";
import { camelize } from "../utils/stringutils";
import { QuantityUtil } from "../onshape-types-utils/quantityutil";
import { UnitUtil } from "../onshape-types-utils/unitutil";
import {
    ParameterValues,
    defaultParameterValue,
    parameterTypeForSpec,
} from "../onshape-utils/partstudiofeature";
import type { OnshapeNode } from "./nodes/onshapenode";
import {
    createStableNameAllocator,
    planExpressionBindings,
    ValueExpression,
} from "../onshape-utils/expressioncodegen";
import { validateGraphNodes } from "./graph-validation";
import { expandGroupInstances } from "./groups/group-expand";
import {
    assignGroupFunctionNames,
    buildGroupFunctionInfos,
    planGroupFunctions,
} from "./groups/group-function";
import {
    escapeFsString,
    groupOutputKeys,
    groupResultVariable,
    groupUsesExpressionPath,
} from "./groups/groupmodel";
import type { NodeFeaturescriptInfo } from "../onshape-utils/featurestudiogenerator";
import { findFeatureScriptStructureError } from "../onshape-utils/featurescriptstructure";
import { debugLinesFromSource, type DebugLinesResult } from "../onshape-utils/evalfeaturescript";
import { GroupNode } from "./nodes/groupinstancenode";
import { CustomFeatureNode } from "./nodes/customfeaturenode";
import { ArrayLiteralNode } from "./nodes/arraynodes";
import { arrayMemberValueToFeaturescript, getArrayMemberSpecs } from "../onshape-utils/parameterarray";
import { getSpecFromFeatureSpec } from "../onshape-utils/bttypetools";
import { UtilityStatementNode, captureVariableFor } from "./nodes/utilitystatementnode";

/**
 * #101: codegen options. `autoIds` (wired live from the editor preference
 * in editorbase) synthesizes each operation node's id as
 * `<parentIdExpr> + "n_<sanitizedNodeId>"`; absent/false preserves the
 * manual wired/literal expression exactly.
 */
export interface GenerateFeatureStudioOptions {
    autoIds?: boolean;
}

/** Quoted strings in `section`, e.g. the lists in rete's "Expected ... Got ..." text. */
function quotedStrings(section: string | undefined): string[] {
    if (section == null) return [];
    return [...section.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

function parseExpectedGot(detail: string): { expected: string[]; got: string[] } | null {
    const expectedAt = detail.indexOf("Expected");
    const gotAt = detail.indexOf("Got", expectedAt);
    if (expectedAt < 0 || gotAt < 0) return null;
    return {
        expected: quotedStrings(detail.slice(expectedAt, gotAt)),
        got: quotedStrings(detail.slice(gotAt)),
    };
}

function quotedList(values: readonly string[]): string {
    return values.map((value) => `"${value}"`).join(", ");
}

/**
 * Translate one rete-engine `fetchInputs` failure into owner-readable text:
 * the consuming node's title/kind, the specific input key(s) involved (from
 * the actual editor connections into that node), the source node's title and
 * source output key, and expected-vs-got property names. When a direct
 * producer (or the node named in rete's `dataflow node <id>` text) is itself
 * in the same failure aggregate, the error is marked as cascading from that
 * upstream node instead of presenting it as independent. The raw rete text
 * is kept, parenthetically, after the readable part.
 */
export function formatFetchInputsFailure(
    editor: NodeEditor<Schemes>,
    nodeId: string,
    detail: string,
    failedNodeIds: ReadonlySet<string>,
): string {
    const node = editor.getNode(nodeId) as OnshapeNode | undefined;
    const type = node?.type ?? "node";
    const title = node?.getTitle() ?? type;
    const connectionsIn = editor.getConnections().filter((connection) => connection.target === nodeId);
    const parsed = parseExpectedGot(detail);
    const missing = parsed == null ? [] : parsed.expected.filter((key) => !parsed.got.includes(key));
    const wanted = missing.length > 0 ? missing : (parsed?.expected ?? []);
    let involved = connectionsIn.filter((connection) => wanted.includes(connection.sourceOutput));
    if (involved.length === 0) {
        involved = connectionsIn;
    }

    const phrases = involved.map((connection) => {
        const source = editor.getNode(connection.source) as OnshapeNode | undefined;
        const sourceTitle = source?.getTitle() ?? source?.type ?? connection.source;
        const sourceType = source?.type ?? "node";
        return `input "${connection.targetInput}" needs "${connection.sourceOutput}" from "${sourceTitle}" (${sourceType})`;
    });

    let readable = phrases.join("; ");
    if (missing.length > 0 && parsed != null) {
        readable += `${readable === "" ? "" : ": "}the source did not provide ${quotedList(missing)} ` +
            `(expected ${quotedList(parsed.expected)}, got ${quotedList(parsed.got)})`;
    } else if (parsed != null && parsed.expected.length > 0) {
        readable += `${readable === "" ? "" : " "}(expected ${quotedList(parsed.expected)}, got ${quotedList(parsed.got)})`;
    }
    if (readable === "") {
        readable = "could not get the values it needs from the nodes wired into it";
    }

    const upstreamIds: string[] = [];
    const addUpstream = (id: string) => {
        if (id !== nodeId && failedNodeIds.has(id) && !upstreamIds.includes(id)) {
            upstreamIds.push(id);
        }
    };
    for (const connection of connectionsIn) {
        addUpstream(connection.source);
    }
    const reteNamed = detail.match(/dataflow node (?:<([^>]+)>|"([^"]+)")/);
    if (reteNamed != null) {
        addUpstream(reteNamed[1] ?? reteNamed[2]);
    }
    const cascade = upstreamIds.map((id) => {
        const upstream = editor.getNode(id) as OnshapeNode | undefined;
        const upstreamTitle = upstream?.getTitle() ?? upstream?.type ?? id;
        const upstreamType = upstream?.type ?? "node";
        return `This is a knock-on (cascade) from "${upstreamTitle}" (${upstreamType}, id "${id}"), which also failed — fix that node first.`;
    }).join(" ");

    return `Node "${type}" (title "${title}", id "${nodeId}"): ${cascade}${cascade === "" ? "" : " "}${readable} (detail: ${detail})`;
}

/**
 * The identifier a consumer reads a statement-style group instance's
 * output through: `context`/`id` pass through by name (in-place
 * mutation), a single valued output is the instance's result variable,
 * and multi-output results are unpacked per output label. Mirrors the
 * return side of the group function (see groups/group-function.ts).
 */
export function groupOutputIdentifier(instance: GroupNode, outputKey: string): string {
    if (outputKey === "context" || outputKey === "id") {
        return outputKey;
    }
    const definition = instance.getDefinition();
    const socket = definition.outputs.find((entry) => entry.id === outputKey);
    if (socket == null) {
        // #94 F5: mirror groups/group-function.ts — an unknown output key
        // is a mis-bound group output, not the whole result map.
        throw new Error(
            `Group instance "${instance.id}" (definition "${definition.id}") ` +
            `references output "${outputKey}", which is not a valued output of the group definition.`,
        );
    }
    if (socket.socketKey === "context" || socket.socketKey === "id") {
        // A known context/id boundary output (not a valued output): the
        // caller's variable mutates in place, so it passes through by name.
        return socket.socketKey;
    }
    const valued = definition.outputs.filter((entry) => entry.socketKey !== "context" && entry.socketKey !== "id");
    const valuedIndex = valued.findIndex((entry) => entry.id === outputKey);
    const keys = groupOutputKeys(definition);
    const result = groupResultVariable(instance.id);
    const key = valuedIndex >= 0 ? keys[valuedIndex] : undefined;
    if (key == null) {
        throw new Error(
            `Group instance "${instance.id}" (definition "${definition.id}") ` +
            `references output "${outputKey}", which is not a valued output of the group definition.`,
        );
    }
    if (keys.length <= 1) {
        return result;
    }
    return `${result}["${escapeFsString(key)}"]`;
}

/**
 * Generate the Feature Studio source for `editor`'s graph.
 *
 * @param engine the dataflow engine installed on `editor` *before* any node was
 *               added. `DataflowEngine` learns about nodes from `nodecreated`
 *               events, so an engine created after the graph exists would throw
 *               "node is not initialized".
 * @returns the generated source, or `undefined` when there is no end node to
 *          generate from.
 */
export async function generateFeatureStudioSource(
    editor: NodeEditor<Schemes>,
    engine: DataflowEngine<Schemes>,
    options: GenerateFeatureStudioOptions = {},
): Promise<string | undefined> {
    const autoIds = options.autoIds === true;
    const nodeProcessor = new ReteOnshapeNodeProcessor(editor);
    const nodeArray = nodeProcessor.processNodes();

    // #14: each group definition compiles to one reusable FeatureScript
    // function and each instance emits a call (see groups/group-function.ts).
    // When a reachable definition cannot compile to a function, the whole
    // graph falls back to inline expansion (groups/group-expand.ts), which
    // inlines correctly or refuses with its existing error. Only
    // instances the pipeline will actually emit (`nodeArray` prunes
    // unreachable nodes) cause a function to be emitted, so no generated
    // function is ever left uncalled.
    let groupFunctionInfos: NodeFeaturescriptInfo[] = [];
    if (editor.getNodes().some((node) => node instanceof GroupNode)) {
        const plan = planGroupFunctions(editor, new Set(nodeArray ?? []));
        if (plan.supported) {
            assignGroupFunctionNames(editor, plan);
            groupFunctionInfos = buildGroupFunctionInfos(plan);
        } else {
            const expanded = await expandGroupInstances(editor);
            if (expanded != null) {
                return generateFeatureStudioSource(expanded.editor, expanded.engine, options);
            }
        }
    }

    if (!nodeArray) {
        console.warn('No nodes to process');
        return;
    }

    // Local-variable naming (issue #42): one global allocator with a single
    // taken-set across every desired name, so a node asking for `x` and a
    // node asking for `x0` can never receive the same identifier. Reuses
    // the #10 allocator (`desired`, then `desired0`, `desired1`, ...).
    const localVariableAllocator = createStableNameAllocator();

    // Helper function to populate a unique variable name
    const createLocalVariableIndentifier = (desired: string, nodeId: string): string =>
        localVariableAllocator.allocate(desired, nodeId);

    // map of consumer node id to map of input key and pointer to producer
    const nodeDataMap: Record<string, Record<string, VariablePointer>[]> = {};

    // map of consumer node id to map of input key and assigned identifier
    const topLevelVariablesMap: Record<string, Record<string, TopLevelVariableDefintion>> = {};

    // Muted head-of-chain (#78): a muted node whose pass-through input
    // (an output key that is also an input key, e.g. `context`) has no
    // producer has nothing to flow through. Its `data()` would omit the
    // pass-through output and the dataflow engine would die with an
    // internal error when a consumer fetches it, so refuse it here with
    // a clean validation error naming the node and the missing producer.
    // Runs before fetchInputs, which is what would otherwise throw.
    {
        const incoming = new Set<string>();
        for (const connection of editor.getConnections()) {
            incoming.add(`${connection.target}:${connection.targetInput}`);
        }
        const problems: string[] = [];
        for (const nodeId of nodeArray) {
            const node = editor.getNode(nodeId) as OnshapeNode | undefined;
            if (node == null || node.muted !== true) continue;
            for (const key of Object.keys(node.outputs ?? {})) {
                if (!(key in (node.inputs ?? {}))) continue;
                if (incoming.has(`${nodeId}:${key}`)) continue;
                // Only invalid when something actually consumes the
                // pass-through output (a disconnected muted node is
                // pruned from nodeArray and emits nothing anyway).
                const consumed = editor.getConnections().some(
                    (connection) => connection.source === nodeId && connection.sourceOutput === key,
                );
                if (!consumed) continue;
                problems.push(
                    `Node "${node.type}" (title "${node.getTitle()}", id "${node.id}"): muted ` +
                        `pass-through input "${key}" has no producer; a muted pass-through node ` +
                        `must have its "${key}" input wired to a producer, or be unmuted/removed.`,
                );
            }
        }
        if (problems.length > 0) {
            throw new Error(`Graph validation failed:\n${problems.join("\n")}`);
        }
    }

    // First pass A: fetch data for all nodes (no symbol registration yet —
    // validation must run, and may refuse the graph, before any node
    // registers an output symbol; issues #43/#48).
    // #94 F1: collect missing-node / invalid-data failures and throw ONE
    // aggregated error naming every offending id (mirroring the muted
    // pass-through check above) instead of warn-and-continue, which used
    // to let consumers generate code against an absent producer.
    {
        type PassAFailure =
            | { kind: "fetch"; nodeId: string; detail: string }
            | { kind: "invalid"; nodeId: string }
            | { kind: "missing"; nodeId: string };
        const failures: PassAFailure[] = [];
        for (const nodeId of nodeArray) {
            const node = editor.getNode(nodeId);
            if (node == null) {
                failures.push({ kind: "missing", nodeId });
                continue;
            }
            let nodeInputs: unknown;
            try {
                nodeInputs = await engine.fetchInputs(nodeId);
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                failures.push({ kind: "fetch", nodeId, detail });
                continue;
            }
            if (!(nodeInputs && typeof nodeInputs === 'object')) {
                failures.push({ kind: "invalid", nodeId });
                continue;
            }
            nodeDataMap[nodeId] = nodeInputs as Record<string, VariablePointer>[];
        }
        if (failures.length > 0) {
            const failedNodeIds = new Set(failures.map((failure) => failure.nodeId));
            const problems = failures.map((failure) => {
                if (failure.kind === "missing") {
                    return `Node id "${failure.nodeId}": could not find the node in the editor.`;
                }
                const node = editor.getNode(failure.nodeId) as OnshapeNode;
                if (failure.kind === "invalid") {
                    return (
                        `Node "${node.type}" (title "${node.getTitle()}", id "${failure.nodeId}"): ` +
                        `did not return valid data.`
                    );
                }
                return formatFetchInputsFailure(editor, failure.nodeId, failure.detail, failedNodeIds);
            });
            throw new Error(`Graph validation failed:\n${problems.join("\n")}`);
        }
    }

    // #14: a muted group instance emits no call. Inline expansion dropped
    // its consumers' connections (they fall back to their own literals);
    // function mode does the same here instead of failing validation like
    // a muted value node would: remove every consumer input whose producer
    // is a muted GroupNode's valued output (a `context`/`id` output that
    // is also an input of the muted instance still passes through below).
    // A muted instance feeding another group instance without a boundary
    // default is refused, mirroring expansion's #76 rule.
    for (const nodeId of nodeArray) {
        const data = nodeDataMap[nodeId];
        if (data == null) continue;
        const consumer = editor.getNode(nodeId);
        for (const key of Object.keys(data)) {
            const pointer = data[key]?.[0];
            if (pointer == null) continue;
            const producer = editor.getNode(pointer.id);
            if (
                producer instanceof GroupNode &&
                producer.muted &&
                !(pointer.name in (producer.inputs ?? {}))
            ) {
                if (consumer instanceof GroupNode) {
                    const socket = consumer
                        .getDefinition()
                        .inputs.find((entry) => entry.id === key);
                    if (socket?.defaultLiteral == null) {
                        throw new Error(
                            `Group expansion refused: group instance ` +
                                `"${consumer.getTitle()}" (id "${consumer.id}") ` +
                                `input "${key}" is wired to a muted node ` +
                                `"${producer.getTitle()}" (id "${producer.id}"), ` +
                                `which emits nothing, and the boundary input has no defaultLiteral; ` +
                                `unmute that node, remove the connection, or set a default literal.`,
                        );
                    }
                }
                delete data[key];
            }
        }
    }

    const producersOf = (nodeId: string): Record<string, { nodeId: string; outputKey: string }> => {
        const producers: Record<string, { nodeId: string; outputKey: string }> = {};
        for (const [key, pointers] of Object.entries(nodeDataMap[nodeId] ?? {})) {
            const pointer = pointers?.[0];
            if (pointer != null) {
                producers[key] = { nodeId: pointer.id, outputKey: pointer.name };
            }
        }
        return producers;
    };

    // Build-time validation (issue #12, plus muted/empty rules for
    // #43/#48): iteration over a Query, unbounded loops, empty math
    // expressions, and consumers of muted value producers are refused
    // before any code — or any output symbol — is generated. Muted nodes
    // themselves are excluded (they emit nothing and are not validated);
    // `validateGraphNodes` checks their consumers separately.
    // Throws an error naming every offending node.
    const activeNodeArray = nodeArray.filter((nodeId) => {
        const node = editor.getNode(nodeId) as OnshapeNode | undefined;
        return node?.muted !== true;
    });
    validateGraphNodes(
        activeNodeArray.map((nodeId) => ({
            node: editor.getNode(nodeId) as OnshapeNode,
            producers: producersOf(nodeId),
        })),
        (id) => editor.getNode(id) as OnshapeNode | undefined,
    );

    // Muted-node pass-through (#43): a consumer wired to a muted node's
    // pass-through socket (output key also an input key, e.g. `context`)
    // resolves through the muted node to the node feeding it — the muted
    // statement emits nothing and its context flows on. Consumers of a
    // muted node's value outputs already failed validation above.
    for (const nodeId of activeNodeArray) {
        const data = nodeDataMap[nodeId];
        if (data == null) continue;
        for (const key of Object.keys(data)) {
            let pointer = data[key]?.[0];
            const seen = new Set<string>();
            while (pointer != null) {
                const producerNode = editor.getNode(pointer.id) as OnshapeNode | undefined;
                if (
                    producerNode?.muted !== true ||
                    !(pointer.name in (producerNode.inputs ?? {})) ||
                    seen.has(pointer.id)
                ) {
                    break;
                }
                seen.add(pointer.id);
                const through = nodeDataMap[pointer.id]?.[pointer.name]?.[0];
                if (through == null) break;
                pointer = through;
                data[key] = [pointer];
            }
        }
    }

    // First pass B: assign variable names to the outputs of non-muted
    // nodes only, so a muted node's output is never registered.
    for (const nodeId of activeNodeArray) {
        const node = editor.getNode(nodeId);
        if (node == null || nodeDataMap[nodeId] == null) {
            continue;
        }
        const topLevelVariables = node.getTopLevelVariables();
        const tLVEntries = Object.entries(topLevelVariables);
        if (tLVEntries.length > 0) {
            const tLVDefinitions: Record<string, TopLevelVariableDefintion> = {};
            for (const [symbol, featurescript] of tLVEntries) {
                const identifier = createLocalVariableIndentifier(symbol, nodeId);
                tLVDefinitions[symbol] = { identifier, featurescript };
            }
            topLevelVariablesMap[nodeId] = tLVDefinitions;
        }
        const nodeVariables = node.getVariableSymbols();
        for (const key of nodeVariables) {
            const actualName = createLocalVariableIndentifier(key, nodeId);
            console.log(`Node ${nodeId} output '${key}' assigned variable name: ${actualName}`);
        }
    }

    // #101: operation-Id expressions. An operation node's Id output carries
    // exactly the expression passed to it. Manual mode echoes the wired
    // producer recursively (unwired: the root define id). Auto mode appends
    // `+ "n_<sanitizedNodeId>"` (allowed Id chars only: a-z A-Z 0-9 _ + - /)
    // to the parent: the wired producer's expression when the id input is
    // wired (wire wins, even in auto mode), else the root define id.
    // Groups: a wired group-boundary `id` resolves through
    // groupOutputIdentifier (pass-through by name); an unwired op inside a
    // group function falls back to the root, and uniqueness across group
    // instances comes from the threaded instance/boundary id flowing in as
    // the function's `id` parameter plus each node's stable component.
    // (Group-function bodies are built in groups/group-function.ts, which
    // does not apply auto synthesis; expanded groups recurse through here.)
    const isOperationNode = (node: unknown): boolean =>
        node instanceof CustomFeatureNode || node instanceof UtilityStatementNode;
    const rootIdExpr = (): string => {
        const define = editor.getNodes().find((n) => n instanceof DefineFeatureNode);
        return (define != null ? localVariableAllocator.lookup("id", define.id) : undefined) ?? "id";
    };
    const idComponentFor = (nodeId: string): string => {
        const cleaned = nodeId.replace(/[^A-Za-z0-9_+\-/]/g, "");
        return `n_${cleaned === "" ? "node" : cleaned}`;
    };
    const genericProducerExpr = (pointer: VariablePointer): string => {
        const producer = editor.getNode(pointer.id);
        if (producer instanceof GroupNode && !groupUsesExpressionPath(producer.getDefinition())) {
            try {
                return groupOutputIdentifier(producer, pointer.name);
            } catch {
                return pointer.name;
            }
        }
        return localVariableAllocator.lookup(pointer.name, pointer.id) ?? pointer.name;
    };
    const operationIdExprCache = new Map<string, string>();
    // Manual mode (autoIds off): an unwired operation falls back to the
    // root id expression. Two such operations would silently share one id
    // (wrong qCreatedBy targeting / regen collisions) — refuse at the
    // second assignment instead.
    const manualRootIdOwners = new Map<string, string>();
    const operationIdExpr = (nodeId: string, stack: Set<string> = new Set()): string => {
        const cached = operationIdExprCache.get(nodeId);
        if (cached != null) return cached;
        if (stack.has(nodeId)) return rootIdExpr();
        stack.add(nodeId);
        const pointer = nodeDataMap[nodeId]?.["id"]?.[0];
        let expr: string;
        if (pointer == null || pointer.id === nodeId) {
            expr = autoIds ? `${rootIdExpr()} + "${idComponentFor(nodeId)}"` : rootIdExpr();
            if (!autoIds) {
                const owner = manualRootIdOwners.get(expr);
                if (owner != null && owner !== nodeId) {
                    stack.delete(nodeId);
                    throw new Error(
                        `Graph validation failed: operation nodes ${owner} and ${nodeId} both use the root id "${expr}" ` +
                        `with auto-assigned operation IDs off; duplicate operation ids corrupt qCreatedBy targeting. ` +
                        `Enable "Auto-assign operation IDs" or wire an explicit Id into one of them.`,
                    );
                }
                manualRootIdOwners.set(expr, nodeId);
            }
        } else {
            const producer = editor.getNode(pointer.id);
            const parent = producer != null && isOperationNode(producer) && pointer.name === "id"
                ? operationIdExpr(pointer.id, stack)
                : genericProducerExpr(pointer);
            expr = autoIds ? `${parent} + "${idComponentFor(nodeId)}"` : parent;
        }
        stack.delete(nodeId);
        operationIdExprCache.set(nodeId, expr);
        return expr;
    };

    // Build the variable mapping for a node's inputs, plus the producing
    // node id per input key (issue #10: the expression IR's dependency
    // edges). Inputs from a value node resolve to its hoisted `var`
    // binding once `expressionBindings` is known; before that (the
    // expression pre-pass) they resolve to the first-pass identifier,
    // which value-node implementers must not bake into their template —
    // they reference inputs by placeholder + producer id instead.
    let expressionBindings = new Map<string, string>();
    const buildVariableMapping = (nodeId: string) => {
        const variableMapping: Record<string, string> = {};
        const inputProducers: Record<string, string> = {};
        const valueDependencies: string[] = [];

        const nodeData = nodeDataMap[nodeId];
        for (const key in nodeData) {
            const variablePointer = nodeData[key]?.[0];
            if (variablePointer == null) {
                continue;
            }
            inputProducers[key] = variablePointer.id;
            if (!valueDependencies.includes(variablePointer.id)) {
                valueDependencies.push(variablePointer.id);
            }
            // #101: an operation node's Id output resolves to the exact id
            // expression passed to that operation (never a hoisted/allocated
            // variable), and is handed to expression consumers as an
            // external identifier so e.g. qCreatedBy substitutes it verbatim.
            const idProducerNode = editor.getNode(variablePointer.id);
            if (variablePointer.name === "id" && idProducerNode != null && isOperationNode(idProducerNode)) {
                const expr = operationIdExpr(variablePointer.id);
                variableMapping[key] = expr;
                inputProducers[key] = expr;
                continue;
            }
            // Statement-group instance id outputs: the member operation's
            // real id is <instance namespace> + "n_<memberId>" (the call
            // site passes the namespaced id into the group function).
            // groupOutputIdentifier's bare "id" pass-through would target
            // the feature root id (qCreatedBy finds nothing) — live-proven
            // 2026-12-15, cabinetgrp boolean tools/targets resolved empty.
            if (idProducerNode instanceof GroupNode && !groupUsesExpressionPath(idProducerNode.getDefinition())) {
                const socket = idProducerNode.getDefinition().outputs.find((entry) => entry.id === variablePointer.name);
                if (socket?.socketKey === "id" && socket.nodeId != null) {
                    const idPointer = nodeDataMap[variablePointer.id]?.["id"]?.[0];
                    const parent = idPointer != null ? genericProducerExpr(idPointer) : rootIdExpr();
                    const instanceExpr = `${parent} + "${idComponentFor(variablePointer.id)}"`;
                    const expr = `${instanceExpr} + "${idComponentFor(socket.nodeId)}"`;
                    variableMapping[key] = autoIds ? expr : "id";
                    inputProducers[key] = variableMapping[key];
                    continue;
                }
            }
            // ParameterArray params take arrays of member MAPS
            // ({"sheetProfileEntities": q, ...}), never bare element
            // arrays: an ArrayLiteralNode wired into one must be
            // wrapped per-element at codegen (live-proven 2026-12-14:
            // loft sheetProfilesArray [v8, v10] failed insert while
            // the stored-value path emitted maps correctly). The
            // driven query member takes the element expression; any
            // other members take their spec defaults.
            {
                const consumerNode = editor.getNode(nodeId);
                const producerCandidate = editor.getNode(variablePointer.id);
                if (consumerNode instanceof CustomFeatureNode && producerCandidate instanceof ArrayLiteralNode) {
                    const specInput = consumerNode.getDefinitionInput() as unknown as {
                        paramInputs?: Record<string, { control?: { getSpec?: () => { type?: string } } }>;
                        featureSpec?: { parameters?: { parameterId?: string }[] };
                    };
                    const paramInput = specInput?.paramInputs?.[key];
                    if (paramInput?.control?.getSpec?.()?.type === "ParameterArray") {
                        const featureSpec = specInput.featureSpec;
                        const rawParam = (featureSpec?.parameters ?? []).find((pp) => pp.parameterId === key);
                        const memberSpecs = rawParam ? getArrayMemberSpecs(rawParam as never) : [];
                        if (memberSpecs.length > 0) {
                            // Wave 2 (nodelib P0-5): the driven member is the
                            // one the spec's itemLabelTemplate names
                            // (#sheetProfileEntities) — that is the member a
                            // wired element stands for. Fall back to the
                            // first Query member, then the first member.
                            const memberIds = memberSpecs.map((m) => String((m as { parameterId?: string }).parameterId ?? ""));
                            const templateRefs = [...String((rawParam as { itemLabelTemplate?: string }).itemLabelTemplate ?? "").matchAll(/#([A-Za-z0-9_]+)/g)].map((m) => m[1]);
                            const templated = templateRefs.map((id) => memberSpecs[memberIds.indexOf(id)]).find((m) => m != null);
                            const drivenMember = templated
                                ?? memberSpecs.find((m) => String((m as { btType?: string }).btType ?? "").includes("Query"))
                                ?? memberSpecs[0];
                            const elementPtrs = Object.entries(nodeDataMap[variablePointer.id] ?? {})
                                .filter(([ek]) => /^e\d+$/.test(ek))
                                .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))
                                .map(([, v]) => v?.[0])
                                .filter((ptr) => ptr != null);
                            const items = elementPtrs.map((ptr) => {
                                const elemExpr = expressionBindings.get(ptr.id)
                                    ?? localVariableAllocator.lookup(ptr.name, ptr.id)
                                    ?? genericProducerExpr(ptr);
                                const entries = memberSpecs.map((member) => {
                                    const memberId = (member as { parameterId?: string }).parameterId ?? "member";
                                    if (member === drivenMember) {
                                        return `"${memberId}": ${elemExpr}`;
                                    }
                                    // Non-driven Query members are inert:
                                    // spec example queries must not leak in.
                                    if (String((member as { btType?: string }).btType ?? "").includes("Query")) {
                                        return `"${memberId}": qNothing()`;
                                    }
                                    // Wave 2: feed the CONVERTED spec default
                                    // (converted.value), not the raw BTM
                                    // defaultValue object — converters expect
                                    // converted shapes (Enum used to emit
                                    // `EnumType.[object Object]`).
                                    const converted = getSpecFromFeatureSpec(member as never);
                                    return `"${memberId}": ${arrayMemberValueToFeaturescript(converted, (converted as { value?: unknown }).value)}`;
                                });
                                return `{${entries.join(", ")}}`;
                            });
                            variableMapping[key] = `[${items.join(", ")}]`;
                            continue;
                        }
                    }
                }
            }
            const hoisted = expressionBindings.get(variablePointer.id);
            if (hoisted != null) {
                variableMapping[key] = hoisted;
                continue;
            }
            // #14: a group instance's outputs do not resolve through the
            // local-variable allocator. Statement-style groups store their
            // result in `groupResult_<instanceId>` (see
            // nodes/groupinstancenode.ts) and multi-output results are
            // unpacked per label; `context`/`id` pass through by name,
            // because the caller's variables are mutated in place. Groups
            // on the expression path are handled by `expressionBindings`
            // above. Statement-style producers are also handed to
            // expression consumers as external identifiers, so their
            // templates substitute the result expression verbatim.
            const producerNode = editor.getNode(variablePointer.id);
            // Wave 3b: a capture statement's capture output resolves to its
            // deterministic assigned variable (mirrors the group-result
            // branch below); expression consumers substitute it verbatim.
            if (producerNode instanceof UtilityStatementNode && producerNode.captureOutputKey() === variablePointer.name) {
                const captureVar = captureVariableFor(producerNode.id);
                variableMapping[key] = captureVar;
                inputProducers[key] = captureVar;
                continue;
            }
            if (producerNode instanceof GroupNode && !groupUsesExpressionPath(producerNode.getDefinition())) {
                const groupIdentifier = groupOutputIdentifier(producerNode, variablePointer.name);
                variableMapping[key] = groupIdentifier;
                inputProducers[key] = groupIdentifier;
                continue;
            }
            // `context` is an in-place pass-through (like group boundary
            // context above): statement ops mutate the caller's context
            // variable, so consumers read it BY NAME. The allocator still
            // reserves context0/context1... for producers that declare it,
            // but no binding ever assigns those names — reading them emits
            // an undeclared identifier (live-proven 2026-12-13: sketch
            // extrude emitted `extrude(context0, ...)` -> FS compile fail
            // -> insert 409 "feature list becoming invalid").
            if (variablePointer.name === "context") {
                variableMapping[key] = "context";
                inputProducers[key] = "context";
                continue;
            }
            // Look up the variable name from the source node's output
            const allocated = localVariableAllocator.lookup(variablePointer.name, variablePointer.id);
            if (allocated != null) {
                // set variable name to unique identifier
                variableMapping[key] = allocated;
                // Define-parameter producers are external identifiers (like
                // group results above): expression consumers substitute
                // inputProducers verbatim, and the define node has no
                // hoisted binding — leaving the producer node id there
                // leaked it into generated FeatureScript (enum fixture:
                // qCreatedBy(..., a111111111111111) for definition.mode).
                if (producerNode instanceof DefineFeatureNode) {
                    inputProducers[key] = allocated;
                }
            } else {
                // #94 F1: a wired input whose producer allocated no
                // identifier is a broken graph, not a template fallback.
                // This branch is only reached for a present
                // VariablePointer (engine.fetchInputs returned a producer
                // for `key`); unwired inputs never enter nodeData, so the
                // legitimate `context`/`id`/std-global template fallbacks
                // (e.g. customfeaturenode.ts `variableMapping['context']
                // || 'context'`) are unaffected. Leaving the key absent
                // previously let templates silently bind the global
                // `context` or emit an undeclared identifier.
                throw new Error(
                    `Graph validation failed: node "${nodeId}" input "${key}" is wired to variable ` +
                    `"${variablePointer.name}" from producer node "${variablePointer.id}", but that producer ` +
                    `allocated no identifier for it.`,
                );
            }
        }

        // add top level variables' identifiers to variableMapping, for the consumers
        const tLVDefinitions = topLevelVariablesMap[nodeId];
        if (tLVDefinitions != null) {
            for (const [key, value] of Object.entries(tLVDefinitions)) {
                variableMapping[key] = value.identifier;
            }
        }
        // #101: in auto mode an operation node's own id argument is the
        // synthesized expression (parent + its component); in manual mode
        // the wired/literal mapping above (or the node's `id` template
        // fallback when unwired) is left untouched.
        const selfNode = editor.getNode(nodeId);
        if (autoIds && selfNode != null && isOperationNode(selfNode)) {
            const expr = operationIdExpr(nodeId);
            variableMapping["id"] = expr;
            inputProducers["id"] = expr;
        }
        // Statement-style group instances: namespace the id parameter per
        // instance (parent expr + this instance's component) so member
        // operations inside the group function get unique ids across
        // placements — bare `id` collided across instances (live-proven
        // 2026-12-15, cabinetgrp: 6 Panel instances, identical extrude ids).
        if (autoIds && selfNode instanceof GroupNode && !groupUsesExpressionPath(selfNode.getDefinition())) {
            const idPointer = nodeDataMap[nodeId]?.["id"]?.[0];
            const parent = idPointer != null ? genericProducerExpr(idPointer) : rootIdExpr();
            const expr = `${parent} + "${idComponentFor(nodeId)}"`;
            variableMapping["id"] = expr;
            inputProducers["id"] = expr;
        }
        return { variableMapping, inputProducers, valueDependencies };
    };

    // Expression pre-pass (issue #10): collect the IR from any value nodes
    // and plan their hoisted bindings, so statement consumers below can
    // reference the `let` names. `assembleFeatureScriptInfo` re-plans the
    // same expressions (a pure function of the list), so the names agree.
    const expressions = new Map<string, ValueExpression>();
    for (const nodeId of activeNodeArray) {
        const node = editor.getNode(nodeId);
        if (node == null || nodeDataMap[nodeId] == null) {
            continue;
        }
        const { variableMapping, inputProducers } = buildVariableMapping(nodeId);
        const expression = node.getExpressionInfo({ variableMapping, inputProducers });
        if (expression != null) {
            expressions.set(nodeId, expression);
        }
    }
    if (expressions.size > 0) {
        expressionBindings = planExpressionBindings([...expressions.values()]).bindings;
    }

    // Second pass: build variable mappings for each node's inputs and generate featurescript representation
    const pipelineNodes: PipelineNodeInfo[] = [];

    for (const nodeId of activeNodeArray) {
        const node = editor.getNode(nodeId);
        if (node == null) {
            continue;
        }

        const { variableMapping, valueDependencies } = buildVariableMapping(nodeId);

        const expression = expressions.get(nodeId);
        if (expression != null) {
            // Value node: no statement lines; the expression is hoisted by
            // `assembleFeatureScriptInfo`.
            pipelineNodes.push({
                id: nodeId,
                type: node.type,
                // Value-node info lines are ignored by the assembler, but
                // inline bn* helpers ride along for collection (pipelineinfo).
                info: { line: '', inlineHelpers: (node as { getInlineHelpers?: () => NodeFeaturescriptInfo["inlineHelpers"] }).getInlineHelpers?.() },
                expression,
                valueDependencies,
                topLevelVariables: topLevelVariablesMap[nodeId],
            });
            console.log(`Generated expression for node ${nodeId}:`, expression);
            continue;
        }

        // Get the feature script info with the variable mapping
        const info = node.getFeatureScriptInfo(variableMapping);
        pipelineNodes.push({
            id: nodeId,
            type: node.type,
            info,
            valueDependencies,
            topLevelVariables: topLevelVariablesMap[nodeId],
        });
        console.log(`Generated feature script for node ${nodeId}:`, node);
    }

    // Group function definitions come first: they must be declared before
    // the feature that calls them, and their own imports are collected by
    // the FeatureStudioGenerator like any other line's.
    const featureScriptInfo = [...groupFunctionInfos, ...assembleFeatureScriptInfo(pipelineNodes, localVariableAllocator.takenNames())];

    console.log('Final featureScriptInfo array:', featureScriptInfo);

    const featureStudioGenerator = new FeatureStudioGenerator();

    const source = featureStudioGenerator.generateFeatureStudioCode(featureScriptInfo);

    // A non-empty string is not the same thing as valid FeatureScript: an
    // unwired graph flattens to the End Feature node alone and would otherwise
    // return a header plus one orphan `});`. Refuse it here, naming the missing
    // Define Feature / End Feature chain, so Build reports an error instead of
    // "Built FeatureScript".
    const structureError = findFeatureScriptStructureError(source);
    if (structureError !== undefined) {
        throw new Error(structureError);
    }

    return source;
}

/**
 * Debug-grid evaluation input (owner ask 2026-12-14: a data-viewer
 * table of ALL graph variables/values via the eval API): the
 * assembled feature body lines plus every `var` they bind. Reuses the
 * full codegen pipeline so bindings/statements are exactly what
 * Build/Run would insert, minus the defineFeature wrapper.
 */
export async function generateDebugEvaluation(
    editor: NodeEditor<Schemes>,
    engine: DataflowEngine<Schemes>,
): Promise<DebugLinesResult> {
    const source = await generateFeatureStudioSource(editor, engine, { autoIds: true });
    return debugLinesFromSource(source);
}

/**
 * The insert value for a parameter whose precondition declares a
 * `defaultValue`, parsed into the typed parameter shape; undefined when
 * the declared default is absent or unparseable for the type (the caller
 * then falls back to the type's neutral default). Quantities arrive as
 * FeatureScript literals (`"800 * millimeter"`); booleans as the literal
 * `true`/`false` or a boolean-typed value; strings verbatim minus one
 * pair of surrounding quotes.
 */
function valueFromPreconditionDefault(
    parameterType: string,
    defaultValue: string | boolean | undefined,
): ReturnType<typeof defaultParameterValue> {
    if (defaultValue === undefined) return undefined;
    switch (parameterType) {
        case 'ValueWithUnits': {
            if (typeof defaultValue !== 'string') return undefined;
            const quantity = QuantityUtil.getValue(defaultValue);
            if (quantity == null) return undefined;
            return {
                type: 'ValueWithUnits',
                value: { value: quantity.value, units: UnitUtil.normalize(quantity.units ?? 'millimeter') },
            } as ReturnType<typeof defaultParameterValue>;
        }
        case 'Boolean': {
            if (typeof defaultValue === 'boolean') return { type: 'Boolean', value: defaultValue } as ReturnType<typeof defaultParameterValue>;
            const text = defaultValue.trim();
            if (text === 'true') return { type: 'Boolean', value: true } as ReturnType<typeof defaultParameterValue>;
            if (text === 'false') return { type: 'Boolean', value: false } as ReturnType<typeof defaultParameterValue>;
            return undefined;
        }
        case 'String': {
            if (typeof defaultValue !== 'string') return undefined;
            const text = defaultValue.trim();
            const unquoted = text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
            return { type: 'String', value: unquoted } as ReturnType<typeof defaultParameterValue>;
        }
        default:
            return undefined;
    }
}

/**
 * What "Run" has to know about the generated feature in order to insert it into
 * a Part Studio: the FeatureScript identifier (`featureType`), a display name,
 * and a value for every parameter the `defineFeature` declares.
 */
export type GeneratedFeatureDescription =
    | { ok: true; featureType: string; featureName: string; parameters: ParameterValues }
    | { ok: false; message: string };

/**
 * Describe the custom feature the graph defines (#2), without touching Onshape.
 *
 * The generated Feature Studio declares exactly one feature — the
 * `define-feature` node's — and its parameters are that node's `precondition`
 * entries (`definition.<id> is <type>`). A parameter's declared precondition
 * `defaultValue` (e.g. `"800 * millimeter"`) is honored when present —
 * inserting the type-neutral 0 instead makes load-bearing parameters
 * degenerate (a 0mm-wide box) and the kernel rejects the feature
 * (live-proven 2026-12-15 with the table fixture). Parameters without a
 * declared default fall back to the type's neutral default (see
 * `defaultParameterValue`): the instance is inserted and then edited in Onshape.
 * A parameter whose spec has no mapping or no default is *not* guessed at; the
 * whole insert is refused naming that parameter, which is the same rule the
 * request builder applies.
 */
export function describeGeneratedFeature(nodes: readonly OnshapeNode[]): GeneratedFeatureDescription {
    const defineNodes = nodes.filter((node): node is DefineFeatureNode => node instanceof DefineFeatureNode);

    if (defineNodes.length === 0) {
        return { ok: false, message: 'Nothing to run: the graph has no Define Feature node.' };
    }
    if (defineNodes.length > 1) {
        return {
            ok: false,
            message:
                `The graph has ${defineNodes.length} Define Feature nodes, so it does not describe a single ` +
                'feature that can be inserted into a Part Studio.',
        };
    }

    const node = defineNodes[0];
    const featureName = node.getTitle();
    if (camelize(featureName) === '') {
        return { ok: false, message: 'Nothing to run: the Define Feature node has no feature type name.' };
    }
    // Onshape keys specs by the exported const name; for titles that
    // collide with std names the const carries a `Feature` suffix
    // (table -> tableFeature) and the insert must send that name.
    const featureType = featureConstNameForTitle(featureName);

    const parameters: ParameterValues = {};
    for (const precondition of node.getPreconditions()) {
        const parameterId = precondition.annotation.value.replace(/\s+/g, '');
        if (parameterId === '') {
            return { ok: false, message: 'The Define Feature node declares a parameter with an empty name.' };
        }
        if (parameters[parameterId] !== undefined) {
            return {
                ok: false,
                message: `The Define Feature node declares the parameter "${parameterId}" twice.`,
            };
        }

        const parameterType = parameterTypeForSpec(precondition.btType);
        if (parameterType === undefined) {
            return {
                ok: false,
                message:
                    `Parameter "${parameterId}" declares ${precondition.btType ?? 'no btType'}, which has no ` +
                    'FeatureScript type mapping; Run cannot build its value.',
            };
        }

        const value =
            valueFromPreconditionDefault(parameterType, precondition.defaultValue) ??
            defaultParameterValue(parameterType);
        if (value === undefined) {
            return {
                ok: false,
                message:
                    `Parameter "${parameterId}" has type "${parameterType}", for which the graph has no value and ` +
                    'no default can be assumed; set it in Onshape after inserting, but Run needs a value to insert.',
            };
        }
        parameters[parameterId] = value;
    }

    return { ok: true, featureType, featureName, parameters };
}

