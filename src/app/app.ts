/**
 * Copyright 2025 "WilliamBagel" William Degele
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the “Software”), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom
 * the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or
 * substantial portions of the Software.

 * THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
 * THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR
 * OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
 * ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
 * OTHER DEALINGS IN THE SOFTWARE.
 */

import { BaseApp } from "./common/baseapp";
import { createApp } from 'vue'
import AppRoot from './App.vue'
import { STD } from "./onshape-utils/stdlib";
import { tooltipDirective } from "./components/tooltip/TooltipDirective";
import { describeLiveSelectionDependencies } from "./onshape-utils/liveselectionguard";
import {
    browserStorage,
    FeatureStudioTarget,
    FeatureStudioTargetSettings,
    formatTarget,
    MemoryStorage,
} from "./onshape-utils/featurestudiotarget";
import {
    GraphIdentity,
    GraphIdentityService,
    createGraphIdentity,
    graphElementNameFor,
    type EnsureOutcome,
    type ResolveResult,
} from "./onshape-utils/graphidentity";
import { NodeStore } from "./onshape-utils/nodestore";
import {
    FeatureStudioUploader,
    UploadOutcome,
} from "./onshape-utils/featurestudioupload";
import { BuildLogStore, type LogSeverity } from "./logging/buildlog";
import { confirm as confirmDialog } from "./ui/dialog";
import {
    FeatureInsertion,
    InsertedFeatureSettings,
    InsertOutcome,
    PartStudioFeatureInserter,
    PartStudioTarget,
    PartStudioTargetSettings,
} from "./onshape-utils/partstudiofeature";
import { resolveRunTarget } from "./onshape-utils/partstudiotarget";
import { cachedSpecResolver, withCachedProvenance } from "./onshape/feature-spec-cache";
import { saveGraphVerified, openGraph, type SaveOutcome, type OpenOutcome, type GraphListing } from "./onshape-utils/graphsaveopen";
import { dialogService } from "./ui/dialog";
import type { SpecResolver, FeatureSpecReference } from "./rete/serialization/graph-schema-types";
import { findFeatureScriptStructureError } from "./onshape-utils/featurescriptstructure";
import type { BTFeatureSpec129 } from "onshape-typescript-fetch";

export class App extends BaseApp {
    public myserver = 'https://onshape-node-editor-web.azurewebsites.net';
    public myclient = 'https://williambagel.github.io/onshape-node-editor';
    public developerMode = false;
    /**
     * #31: graphs known in this session and the one currently deployed. The
     * deploy target is the active document (`documentId`/`workspaceId` from
     * the extension bootstrap) plus the active graph's recorded element ids —
     * the browser-stored `feature-studio-target` key is NOT an authority
     * anymore and its legacy value is cleared in `start()`.
     */
    public graphIdentities: GraphIdentity[] = [];
    public activeGraphIdentity: GraphIdentity | undefined;
    /**
     * Supplies the serialized form of the open editor graph when a graph is
     * created, so it can be written into the new graph element. Left unset
     * until the Save/Open path (#6) exposes the editor serializer; the
     * element is still created per graph and the write goes through
     * `NodeStore.setNodeData` once a provider exists.
     */
    public serializedGraphProvider: (() => string | undefined) | undefined = undefined;

    /**
     * #6: replace the editor's contents with a stored graph. Assigned by
     * App.vue once the editor exists. Resolves with the loaded node count
     * and any non-fatal load warnings; rejects when the graph cannot load.
     */
    public loadGraphProvider: ((reteJSON: string, resolveSpec: SpecResolver) => Promise<{ nodes: number; warnings: string[] }>) | undefined = undefined;
    /**
     * #2: the Part Studio the generated feature is inserted into. A separate
     * field (and a separate storage key) from the Feature Studio target: the
     * defining element and the consumer element are different documents tabs,
     * and mixing them up is the defect the issue warns about.
     */
    public partStudioTargets = new PartStudioTargetSettings(browserStorage() ?? new MemoryStorage());
    /**
     * #89/#92: identity of the feature a successful Run inserted, so a re-Run
     * updates it in place. Same browser-storage wiring as `partStudioTargets`;
     * without browser storage this degrades to session-only memory.
     */
    public insertedFeatures = new InsertedFeatureSettings(browserStorage() ?? new MemoryStorage());
    /**
     * #4: the build/upload/run log. Everything the pipeline reports lands here
     * and is rendered by `LogPanel.vue`; the panel is the only place those
     * outcomes are visible (the console is no longer the log).
     */
    public log = new BuildLogStore();
    /**
     * Confirmation for overwriting a non-empty Feature Studio. Routed through
     * the in-app dialog service (#34) but kept as a replaceable seam: a test
     * can assign a synchronous stub, and every caller already `await`s it.
     */
    public confirmUpload: (diffText: string) => boolean | Promise<boolean> = async (diffText) => {
        try {
            return await confirmDialog({
                title: 'Overwrite Feature Studio?',
                body: diffText,
                confirmLabel: 'Overwrite',
                danger: true,
            });
        } catch {
            return false;
        }
    };

    /**
     * Confirmation for creating a Feature Studio + graph element in the
     * user's document (#31). Same seam as `confirmUpload`: the in-app dialog
     * is the default, tests substitute a stub.
     */
    public confirmCreateGraph: (message: string) => boolean | Promise<boolean> = async (message) => {
        try {
            return await confirmDialog({
                title: 'Create node graph in this document?',
                body: message,
                confirmLabel: 'Create',
            });
        } catch {
            return false;
        }
    };

    public start(): void {
        // #31: the browser-stored `feature-studio-target` key must not survive
        // as the Feature Studio authority; drop any legacy value now that the
        // deploy target is the active document plus the graph's recorded ids.
        new FeatureStudioTargetSettings(browserStorage() ?? new MemoryStorage()).clear();

        this.startVueApp(this.developerMode);

        this.getStandardLibrary();
    }

    /* --- #31: graph identity / deploy target --------------------------- */

    /**
     * The deploy target: the active document plus the active graph's recorded
     * Feature Studio element id. `undefined` until a graph exists in this
     * session — resolution against the document's elements happens in
     * `resolveGraphTarget()` before any write.
     */
    public getFeatureStudioTarget(): FeatureStudioTarget | undefined {
        const identity = this.activeGraphIdentity;
        if (identity == null || this.documentId === '' || this.workspaceId === '') {
            return undefined;
        }
        return {
            did: this.documentId,
            wvm: 'w',
            wvmid: this.workspaceId,
            eid: identity.featureStudioElementId,
        };
    }

    private graphIdentityService(): GraphIdentityService | undefined {
        const api = this.onshape;
        if (api == null || this.documentId === '' || this.workspaceId === '') {
            return undefined;
        }
        const did = this.documentId;
        const wid = this.workspaceId;
        return new GraphIdentityService({
            apis: {
                documentApi: api.documentApi,
                featureStudioApi: api.featureStudioApi,
                // Reuses the existing AppStorage/NodeStore element machinery.
                createGraphElement: (elementName) =>
                    new NodeStore(api).createGraphElement(did, wid, elementName),
                persistGraph: async (graphElementId, serializedGraph) => {
                    const store = new NodeStore(api);
                    await store.initFromExisting(did, graphElementId, graphElementNameFor(''));
                    await store.setNodeData({ reteJSON: serializedGraph });
                },
            },
            context: { did, workspaceId: wid },
            confirm: (message) => this.confirmCreateGraph(message),
            report: (severity, message, source) => this.reportMessage(message, severity, source),
            getSerializedGraph: () => this.serializedGraphProvider?.(),
        });
    }

    private registerGraph(identity: GraphIdentity): void {
        if (!this.graphIdentities.some((known) => known.graphElementId === identity.graphElementId)) {
            this.graphIdentities.push(identity);
        }
        this.activeGraphIdentity = identity;
    }

    /**
     * Forget the active graph binding (per-graph studios, 2026-12-15): a
     * graph loaded outside the open flow (dev/CDP `controls.loadGraph`) must
     * not keep uploading into the previously active graph's studio. The next
     * write re-ensures identity for the loaded graph's own name, creating or
     * adopting ITS studio.
     */
    public clearActiveGraphIdentity(): void {
        this.activeGraphIdentity = undefined;
    }

    /** Per-graph studios: every Feature Studio element in the document. */
    public async listFeatureStudios(): Promise<{ id: string; name: string }[]> {
        const api = this.onshape;
        if (api == null || this.documentId === '' || this.workspaceId === '') return [];
        const elements = await api.documentApi.getElementsInDocument({
            did: this.documentId,
            wvm: 'w',
            wvmid: this.workspaceId,
        });
        return (elements ?? [])
            .filter((element) => element?.elementType === 'FEATURESTUDIO' && element.id != null)
            .map((element) => ({ id: element.id as string, name: typeof element.name === 'string' ? element.name : (element.id as string) }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /** Per-graph studios: create a named Feature Studio element; returns its id. */
    public async createNamedFeatureStudio(name: string): Promise<string | undefined> {
        const api = this.onshape;
        if (api == null || this.documentId === '' || this.workspaceId === '') return undefined;
        const studio = await api.featureStudioApi.createFeatureStudio({
            did: this.documentId,
            wid: this.workspaceId,
            bTModelElementParams: { name },
        });
        return typeof studio?.id === 'string' ? studio.id : undefined;
    }

    /**
     * Per-graph studios: rebind the active graph to another studio (an
     * element id, or `'__new__'` to create one). The previous studio's
     * contents are left untouched; the next Upload writes wholesale to the
     * new studio. Run inserts from the new namespace (a fresh Part Studio
     * row; the old row keeps the old studio's feature).
     */
    public async moveActiveGraphToStudio(target: string): Promise<void> {
        const identity = this.activeGraphIdentity;
        if (identity == null) return;
        let eid = target;
        if (target === '__new__') {
            const created = await this.createNamedFeatureStudio(`${identity.graphName} studio`);
            if (created === undefined) {
                this.reportMessage('Move graph: creating a new Feature Studio failed.', 'error', 'editor');
                return;
            }
            eid = created;
        }
        const moved: GraphIdentity = { ...identity, featureStudioElementId: eid };
        this.graphIdentities = this.graphIdentities.map((known) =>
            known.graphElementId === moved.graphElementId ? moved : known,
        );
        this.activeGraphIdentity = moved;
        this.reportMessage(
            `Moved graph "${moved.graphName}" to Feature Studio ${eid}. Next Upload writes there; the previous studio is untouched.`,
            'info',
            'editor',
        );
    }

    /**
     * Resolve the active graph against the active document's elements. Drift
     * is reported through the log (`severity: 'error'`, source `upload`) and
     * the caller must not write.
     */
    public async resolveGraphTarget(): Promise<ResolveResult | undefined> {
        const service = this.graphIdentityService();
        if (service == null || this.activeGraphIdentity == null) {
            return undefined;
        }
        return service.resolve(this.activeGraphIdentity);
    }

    /**
     * First open / deploy: resolve the active graph, or offer "Make new node
     * graph" and create its Feature Studio + graph element. Returns the
     * outcome; a successful create/resolve makes the graph the active one.
     */
    public async ensureGraphForDeploy(graphName: string): Promise<EnsureOutcome | undefined> {
        const service = this.graphIdentityService();
        if (service == null) {
            this.reportMessage(
                'No active Onshape document: the app must run inside an Onshape document to deploy.',
                'error',
                'upload',
            );
            return undefined;
        }
        const outcome = await service.ensureGraph(this.activeGraphIdentity, graphName);
        if (outcome.status === 'created' || outcome.status === 'resolved') {
            this.registerGraph(outcome.identity);
        }
        return outcome;
    }

    /**
     * Adopt-only first step (#103): bind an existing sole-claimant graph by
     * name without prompting. Returns true when a graph is now active.
     * Used by the UI before the name prompt so known graphs never prompt.
     */
    public async tryAdoptExistingGraph(graphName: string): Promise<boolean> {
        const service = this.graphIdentityService();
        if (service == null) return false;
        const adopted = await service.adoptByName(graphName);
        if (adopted === undefined) return false;
        this.registerGraph(adopted);
        return true;
    }

    /** `+`: an additional graph with its own studio and element. */
    public async createAdditionalGraph(graphName: string): Promise<EnsureOutcome | undefined> {
        const service = this.graphIdentityService();
        if (service == null) {
            this.reportMessage(
                'No active Onshape document: the app must run inside an Onshape document to create a graph.',
                'error',
                'editor',
            );
            return undefined;
        }
        const outcome = await service.createAdditionalGraph(graphName);
        if (outcome.status === 'created') {
            this.registerGraph(outcome.identity);
        }
        return outcome;
    }

    /**
     * #6: write the open graph into its `NodeStore` element, then read it
     * back and only claim success on an exact round-trip. With no active
     * graph yet, the element (and its Feature Studio) is created first —
     * that create path (`ensureGraphForDeploy`) already persists the
     * serialized graph through the provider, and the read-back below is
     * what verifies it. Every outcome is reported through the log.
     */
    public async saveGraph(graphName: string): Promise<SaveOutcome> {
        const api = this.onshape;
        const did = this.documentId;
        const wid = this.workspaceId;
        const name = graphName.trim() === '' ? 'Untitled graph' : graphName.trim();
        if (api == null || did === '' || wid === '') {
            const outcome: SaveOutcome = {
                status: 'failed',
                stage: 'write',
                message: 'No active Onshape document: the app must run inside an Onshape document to save.',
            };
            this.reportMessage(`Save failed (write): ${outcome.message}`, 'error', 'editor');
            return outcome;
        }

        const writeToActiveElement = async (reteJSON: string): Promise<void> => {
            const identity = this.activeGraphIdentity;
            if (identity == null) {
                throw new Error('No active graph element to write to.');
            }
            const store = new NodeStore(api);
            await store.initFromExisting(did, identity.graphElementId, graphElementNameFor(identity.graphName));
            await store.setNodeData({ reteJSON });
        };

        const outcome = await saveGraphVerified({
            serialize: () => {
                const serialized = this.serializedGraphProvider?.();
                if (typeof serialized !== 'string' || serialized === '') {
                    throw new Error('No editor graph is available to save yet.');
                }
                return serialized;
            },
            storage: {
                write: async (reteJSON) => {
                    if (this.activeGraphIdentity != null) {
                        await writeToActiveElement(reteJSON);
                        return;
                    }
                    const ensured = await this.ensureGraphForDeploy(name);
                    if (ensured == null) {
                        throw new Error('Could not create a graph element in this document.');
                    }
                    if (ensured.status === 'created') {
                        // ensureGraphForDeploy's persistGraph already wrote the
                        // serialized graph into the new element; the read-back
                        // in saveGraphVerified is what verifies it.
                        return;
                    }
                    if (ensured.status === 'resolved') {
                        await writeToActiveElement(reteJSON);
                        return;
                    }
                    if (ensured.status === 'failed') {
                        throw new Error(ensured.message);
                    }
                    if (ensured.status === 'drift') {
                        throw new Error(ensured.issues.map((issue) => issue.message).join(' '));
                    }
                    throw new Error(`Creating graph "${name}" was cancelled; nothing was saved.`);
                },
                read: async () => {
                    const identity = this.activeGraphIdentity;
                    if (identity == null) {
                        return undefined;
                    }
                    const store = new NodeStore(api);
                    await store.initFromExisting(did, identity.graphElementId, graphElementNameFor(identity.graphName));
                    const data = await store.getNodeData();
                    return data?.reteJSON;
                },
            },
        });

        if (outcome.status === 'saved') {
            this.reportMessage(
                `Saved graph "${this.activeGraphIdentity?.graphName ?? name}" (${outcome.bytes} bytes; verified by reading it back).`,
                'info',
                'editor',
            );
        } else {
            this.reportMessage(`Save failed (${outcome.stage}): ${outcome.message}`, 'error', 'editor');
        }
        return outcome;
    }

    /**
     * #6: list the saved graphs in the active document — the app elements
     * named `<graph name> graph` that hold a serialized graph. Sorted by
     * name so the picker is stable across sessions.
     */
    public async listSavedGraphs(): Promise<GraphListing[]> {
        const api = this.onshape;
        if (api == null || this.documentId === '' || this.workspaceId === '') {
            throw new Error('No active Onshape document: the app must run inside an Onshape document to open a graph.');
        }
        const elements = await api.documentApi.getElementsInDocument({
            did: this.documentId,
            wvm: 'w',
            wvmid: this.workspaceId,
        });
        const suffix = ' graph';
        return (elements ?? [])
            .filter((element) => element?.elementType === 'APPLICATION' && typeof element.name === 'string' && element.name.endsWith(suffix) && element.id != null)
            .map((element) => ({ id: element.id as string, name: (element.name as string).slice(0, -suffix.length) }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /** #6: read one saved graph's serialized form from its element. */
    public async readSavedGraph(elementId: string): Promise<string | undefined> {
        const api = this.onshape;
        if (api == null) {
            throw new Error('No active Onshape document: the app must run inside an Onshape document to open a graph.');
        }
        const store = new NodeStore(api);
        await store.initFromExisting(this.documentId, elementId, undefined);
        const data = await store.getNodeData();
        return data?.reteJSON;
    }

    /**
     * #6: resolve stored `CustomFeature` spec references against the
     * active graph's defining Feature Studio. Spec bodies are ~1,000-line
     * documents that belong to Onshape; the graph file only carries the
     * reference (`featureType` + the `e<eid>::m<microversion>` namespace
     * the spec was read at), so the spec is read back from that studio.
     * Returns a resolver that refuses (`undefined`) anything it cannot
     * resolve, which fails the load with the node named.
     */
    private async specResolverFor(reteJSON: string): Promise<SpecResolver> {
        let refs: FeatureSpecReference[] = [];
        try {
            const parsed = JSON.parse(reteJSON) as { nodes?: Array<{ kind?: string; spec?: FeatureSpecReference }> };
            refs = (parsed.nodes ?? [])
                .filter((node) => node.kind === 'CustomFeature' && node.spec != null)
                .map((node) => node.spec as FeatureSpecReference);
        } catch {
            // Not JSON: the deserializer will report that precisely.
            return () => undefined;
        }
        if (refs.length === 0) {
            return () => undefined;
        }
        const api = this.onshape;
        const liveKeys = new Map<string, FeatureSpecReference>();
        const target = this.getFeatureStudioTarget();
        let specs: BTFeatureSpec129[] = [];
        let liveSpecs: BTFeatureSpec129[] = [];
        if (api != null) {
            if (target != null) {
                try {
                    const response = await api.featureStudioApi.getFeatureStudioSpecs({
                        did: target.did,
                        wvm: target.wvm,
                        wvmid: target.wvmid,
                        eid: target.eid,
                    });
                    specs = response?.featureSpecs ?? [];
                } catch {
                    // Fall through: the chained resolver below still serves
                    // cached specs, and refuses the rest by name.
                }
            }
            // Cross-document refs (did present): read specs from their own
            // defining element instead of assuming the active graph's studio.
            for (const ref of refs) {
                if (ref.did != null && ref.eid != null && ref.wvmid != null) {
                    liveKeys.set(`${ref.did}/${ref.wvmid}/${ref.eid}`, ref);
                }
            }
            for (const ref of liveKeys.values()) {
                try {
                    const response = await api.featureStudioApi.getFeatureStudioSpecs({
                        did: ref.did as string,
                        wvm: ref.wvm ?? 'w',
                        wvmid: ref.wvmid as string,
                        eid: ref.eid as string,
                    });
                    liveSpecs.push(...(response?.featureSpecs ?? []));
                } catch {
                    // Per-element miss: the chained resolver refuses by name.
                }
            }
        }
        const eidOf = (spec: BTFeatureSpec129): string | null => {
            const namespace = typeof spec.namespace === 'string' ? spec.namespace : '';
            const match = /^e([0-9a-f]+)::m/.exec(namespace);
            return match?.[1] ?? null;
        };
        const findIn = (pool: BTFeatureSpec129[]) => (ref: FeatureSpecReference) => pool.find(
            (spec) => spec.featureType === ref.featureType && (ref.eid == null || eidOf(spec) === ref.eid),
        );
        // Chain: committed-cache specs first (they resolve cross-document
        // Standard Library elements by eid — the defining-studio fetch below
        // can never see those), then live per-element fetches for refs that
        // carry a document, then the active graph's defining studio.
        const resolver = ((ref: FeatureSpecReference) =>
            cachedSpecResolver(ref) ?? findIn(liveSpecs)(ref) ?? findIn(specs)(ref)) as SpecResolver & {
                referenceFor?: (ref: FeatureSpecReference) => FeatureSpecReference | undefined;
            };
        // Provenance for restored nodes: which tier served the spec decides
        // the defining document. Live per-element fetches know theirs from
        // the ref they fetched with; the defining-studio tier knows its
        // target; the cache tier fills from committed provenance. This is
        // what lets a graph saved with did=null regain triple imports.
        resolver.referenceFor = (ref: FeatureSpecReference) => {
            for (const live of liveKeys.values()) {
                if (live.eid != null && live.eid === ref.eid && live.featureType === ref.featureType) {
                    return { ...live, microversion: live.microversion ?? ref.microversion };
                }
            }
            const defining = findIn(specs)(ref);
            if (defining != null && target != null) {
                const microversion = /^e[0-9a-f]+::m([0-9a-f]+)$/.exec(typeof defining.namespace === 'string' ? defining.namespace : '')?.[1];
                return {
                    did: target.did,
                    wvm: target.wvm,
                    wvmid: target.wvmid,
                    eid: eidOf(defining) ?? ref.eid,
                    featureType: ref.featureType,
                    microversion: microversion ?? ref.microversion,
                };
            }
            if (cachedSpecResolver(ref) != null) {
                return withCachedProvenance({ ...ref });
            }
            return undefined;
        };
        return resolver;
    }

    /**
     * #6: open a saved graph into the editor — pick from the in-app
     * dialog's list, confirm replacing the current content, then load.
     * Every outcome (including cancellations) is reported through the log.
     */
    public async openGraph(): Promise<OpenOutcome> {
        const outcome = await openGraph({
            list: () => this.listSavedGraphs(),
            choose: (graphs) => dialogService.chooseOption({
                title: 'Open graph',
                body: 'Choose a saved graph. The current editor content will be replaced.',
                options: graphs.map((graph) => ({ value: graph.id, label: graph.name })),
            }),
            confirmReplace: (graphName) => dialogService.confirm({
                title: `Open "${graphName}"?`,
                body: 'This replaces the current editor content. Unsaved changes will be lost.',
                confirmLabel: 'Open graph',
                danger: true,
            }),
            read: (id) => this.readSavedGraph(id),
            apply: async (reteJSON) => {
                const load = this.loadGraphProvider;
                if (load == null) {
                    throw new Error('The editor is not ready yet; try opening the graph again in a moment.');
                }
                const resolveSpec = await this.specResolverFor(reteJSON);
                return load(reteJSON, resolveSpec);
            },
        });

        if (outcome.status === 'opened') {
            // The opened element becomes the active graph, so the next
            // Save writes back to it. Its Feature Studio (created with
            // the graph's name) is looked up by name; when it cannot be
            // found the identity is left unchanged rather than guessed.
            const chosen = (await this.listSavedGraphs().catch(() => [] as GraphListing[]))
                .find((graph) => graph.name === outcome.graphName);
            if (chosen != null) {
                const elements = await this.onshape?.documentApi.getElementsInDocument({
                    did: this.documentId,
                    wvm: 'w',
                    wvmid: this.workspaceId,
                }).catch(() => []);
                const studio = (elements ?? []).find(
                    (element) => element?.elementType === 'FEATURESTUDIO' && element.name === outcome.graphName && element.id != null,
                );
                if (studio?.id != null) {
                    const identity = createGraphIdentity(outcome.graphName, studio.id, chosen.id);
                    this.graphIdentities = [...this.graphIdentities.filter((item) => item.graphElementId !== chosen.id), identity];
                    this.activeGraphIdentity = identity;
                }
            }
            this.reportMessage(
                `Opened graph "${outcome.graphName}" (${outcome.nodes} nodes).`,
                'info',
                'editor',
            );
            for (const warning of outcome.warnings) {
                this.reportMessage(warning, 'warning', 'editor');
            }
        } else if (outcome.status === 'empty') {
            this.reportMessage('No saved graphs in this document yet. Use Save to store the current graph first.', 'warning', 'editor');
        } else if (outcome.status === 'failed') {
            this.reportMessage(`Open failed (${outcome.stage}): ${outcome.message}`, 'error', 'editor');
        }
        return outcome;
    }

    /**
     * #4: record a user-facing message in the log and show it as a bubble.
     *
     * Severity is the caller's decision (never sniffed from the text); the
     * default keeps existing one-line callers informational. `source` names the
     * pipeline stage: `build`, `upload`, `run`, or `editor` for everything else.
     */
    public reportMessage(
        message: string,
        severity: LogSeverity = 'info',
        source: string = 'editor',
    ): void {
        if (message == null || message === '') return;
        this.log.add({ severity, source, message });
        this.clientMessaging?.showMessageBubble(message);
    }

    /**
     * #4: the Build button's outcome.
     *
     * `source` is what `studioEvents.build()` resolved to (`undefined` when the
     * generator found nothing to generate from). The generated FeatureScript is
     * attached as `detail` so the panel can show it instead of the console.
     */
    public reportBuildResult(source: string | undefined, failure?: string): void {
        if (failure !== undefined) {
            this.log.add({ severity: 'error', source: 'build', message: `Build failed: ${failure}` });
            return;
        }
        if (typeof source !== 'string' || source === '') {
            this.log.add({
                severity: 'error',
                source: 'build',
                message: 'Build produced no FeatureScript. Connect a Define Feature to an End Feature and try again.',
            });
            return;
        }
        // A non-empty string is not proof of success: `generateFeatureStudioSource`
        // now throws on malformed output, and this check keeps a future caller
        // that hands Build an unwrapped source from logging it as "Built".
        const structureError = findFeatureScriptStructureError(source);
        if (structureError !== undefined) {
            this.log.add({
                severity: 'error',
                source: 'build',
                message: `Build failed: ${structureError}`,
                detail: source,
                detailLabel: 'Rejected FeatureScript',
            });
            return;
        }
        this.log.add({
            severity: 'info',
            source: 'build',
            message: `Built FeatureScript (${source.length} bytes).`,
            detail: source,
            detailLabel: 'Generated FeatureScript',
        });
    }

    /**
     * #4: one typed entry per Run, with the failure text as the panel's detail
     * block. Severity comes from the typed `InsertOutcome`, never from the text -
     * the same rule `reportUploadOutcome` follows.
     *
     * (The merge that landed #2 next to #4 replaced #4's "Run is not implemented"
     * placeholder: Run is implemented now, so that entry had no way to be reached.)
     */
    private reportInsertOutcome(outcome: InsertOutcome): void {
        switch (outcome.status) {
            case 'inserted':
                this.log.add({
                    severity: 'info',
                    source: 'run',
                    message: `${outcome.updated === true ? 'Updated' : 'Inserted'} ${outcome.featureType} into the Part Studio${outcome.featureId !== undefined ? ` (feature ${outcome.featureId})` : ''}.`,
                    detail: JSON.stringify({ namespace: outcome.namespace, parameters: outcome.parameters }, null, 2),
                    detailLabel: outcome.updated === true ? 'Updated feature request' : 'Inserted feature request',
                });
                return;
            case 'rejected':
                this.log.add({
                    severity: 'error',
                    source: 'run',
                    message: `Run rejected the feature${outcome.removed ? ' (the half-created feature was removed)' : ''}: ${outcome.message}`,
                    detail: outcome.message,
                    detailLabel: 'FeatureScript problems',
                });
                return;
            case 'skew':
                this.log.add({
                    severity: 'error',
                    source: 'run',
                    message: `Run refused on microversion skew: ${outcome.message}`,
                    detail: JSON.stringify(outcome.skew, null, 2),
                    detailLabel: 'Microversion skew',
                });
                return;
            case 'failed':
                this.log.add({
                    severity: 'error',
                    source: 'run',
                    message: `Run failed (${outcome.stage}): ${outcome.message}`,
                });
                return;
        }
    }

    /** #4: the upload flow's typed result. Text bodies stay verbatim. */
    private reportUploadOutcome(outcome: UploadOutcome): void {
        switch (outcome.status) {
            case 'uploaded':
                this.log.add({
                    severity: 'info',
                    source: 'upload',
                    message: `${outcome.created ? 'Created and wrote' : 'Wrote'} ${outcome.contents.length} bytes to Feature Studio ${outcome.target.eid}.`,
                    detail: outcome.contents,
                    detailLabel: 'Uploaded FeatureScript',
                });
                return;
            case 'unchanged':
                this.log.add({
                    severity: 'info',
                    source: 'upload',
                    message: `Feature Studio ${outcome.target.eid} is already up to date; nothing was written.`,
                    detail: outcome.contents,
                    detailLabel: 'FeatureScript already in the Feature Studio',
                });
                return;
            case 'cancelled':
                this.log.add({
                    severity: 'warning',
                    source: 'upload',
                    message: 'Upload cancelled; the Feature Studio was not modified.',
                });
                return;
            case 'failed':
                this.log.add({
                    severity: 'error',
                    source: 'upload',
                    message: `Upload failed (${outcome.stage}): ${outcome.message}`,
                });
                return;
        }
    }

    /**
     * Upload the generated FeatureScript to the configured Feature Studio.
     *
     * `source` is the string `generateFeatureStudioSource()` returned; it is
     * handed to Onshape byte-for-byte. Returns the outcome so the caller (and
     * tests) can tell "wrote", "already up to date" and "refused" apart.
     */
    public async uploadFeatureStudio(source: string | undefined): Promise<UploadOutcome> {
        // #31: drift blocks the write. Resolve the active graph against the
        // document's elements first; a missing studio/element or two elements
        // claiming one graph is reported and nothing is written.
        const identity = this.activeGraphIdentity;
        if (identity != null) {
            const resolved = await this.resolveGraphTarget();
            if (resolved?.status === 'drift') {
                const outcome: UploadOutcome = {
                    status: 'failed',
                    stage: 'target',
                    message:
                        `Deploy target drift for graph "${identity.graphName}": ` +
                        resolved.issues.map((issue) => issue.message).join(' '),
                };
                this.reportUploadOutcome(outcome);
                return outcome;
            }
        }
        const featureStudioApi = this.onshape?.featureStudioApi;
        const latestVersionByDid = new Map<string, string | undefined>();
        const uploader = new FeatureStudioUploader({
            api: featureStudioApi,
            getTarget: () => this.getFeatureStudioTarget(),
            // The uploader's per-step messages stay on the parent-frame bubble
            // path; the typed panel entry is written once, below, from the
            // returned outcome so its severity and detail are known exactly.
            notify: (message) => this.clientMessaging?.showMessageBubble(message),
            confirm: (diffText) => this.confirmUpload(diffText),
            // Refresh cross-document imports at upload time. A workspace
            // path (did/wvmid/eid) only resolves inside its own document —
            // from another document the build fails "Module not found for
            // import" — so rewrite the middle segment to the defining
            // document's latest RELEASED version id and pin the element
            // microversion in that version (specs namespace). Documents
            // with no released version keep the original workspace import.
            resolveImportVersion: async (did, wvmid, eid) => {
                if (featureStudioApi == null) return null;
                let wv: 'w' | 'v' = 'w';
                let wvid = wvmid;
                let versionId: string | undefined;
                try {
                    const cached = latestVersionByDid.get(did);
                    if (cached !== undefined) {
                        versionId = cached;
                    } else {
                        const versions = (await this.onshape?.documentApi?.getDocumentVersions({ did })) ?? [];
                        let latestAt = Number.NEGATIVE_INFINITY;
                        for (const v of versions) {
                            const id = typeof v?.id === 'string' ? v.id : '';
                            const at = v?.createdAt instanceof Date ? v.createdAt.getTime() : Date.parse(String(v?.createdAt ?? ''));
                            if (id !== '' && Number.isFinite(at) && at > latestAt) {
                                latestAt = at;
                                versionId = id;
                            }
                        }
                        latestVersionByDid.set(did, versionId);
                    }
                } catch {
                    versionId = undefined;
                }
                if (versionId) {
                    wv = 'v';
                    wvid = versionId;
                }
                const response = await featureStudioApi.getFeatureStudioSpecs({
                    did,
                    wvm: wv,
                    wvmid: wvid,
                    eid,
                });
                for (const spec of response?.featureSpecs ?? []) {
                    const namespace = typeof spec.namespace === 'string' ? spec.namespace : '';
                    const match = /^e[0-9a-f]+::m([0-9a-f]+)$/.exec(namespace);
                    if (match?.[1]) {
                        return versionId ? { wvmid: versionId, microversion: match[1] } : match[1];
                    }
                }
                return null;
            },
        });
        return uploader.upload(source).then((outcome) => {
            this.reportUploadOutcome(outcome);
            return outcome;
        });
    }

    /* --- #2: Part Studio insertion target ------------------------------- */

    /** The persisted Part Studio target, or `undefined` when none is set. */
    public getPartStudioTarget(): PartStudioTarget | undefined {
        return this.partStudioTargets.get();
    }

    /** Persist a Part Studio target from a typed object or its `did=...&wvm=...` string form. */
    public setPartStudioTarget(target: PartStudioTarget | string): PartStudioTarget {
        const stored = this.partStudioTargets.set(target);
        this.reportMessage(`Part Studio target set to ${formatTarget(stored)}`);
        return stored;
    }

    /** A starting point for the target prompt: this document and workspace, no element id. */
    public suggestPartStudioTarget(): string {
        return `did=${this.documentId ?? ''},wvm=w,wvmid=${this.workspaceId ?? ''},eid=`;
    }

    /**
     * #2 / #74: resolve the run target from the active document.
     *
     * The persisted target is validated against the active document's element
     * list (via `resolveRunTarget`) before it is used — a target from another
     * document, a version/microversion target, or a deleted element never
     * wins. When exactly one Part Studio exists it is persisted and returned,
     * even if a stale target was stored. Zero or multiple Part Studios clears
     * any stale target and returns `undefined`; the caller then falls back to
     * the manual picker. Without an active document no target is trusted.
     */
    public async resolveSinglePartStudioTarget(): Promise<PartStudioTarget | undefined> {
        const existing = this.getPartStudioTarget();

        const documentApi = this.onshape?.documentApi;
        if (documentApi == null || this.documentId === '' || this.workspaceId === '') {
            this.reportMessage(
                'Cannot auto-select a Part Studio: no active Onshape document. Choose the Part Studio target manually.',
                'warning',
                'run',
            );
            return undefined;
        }

        let result;
        try {
            result = await resolveRunTarget(
                documentApi,
                {
                    did: this.documentId,
                    workspaceId: this.workspaceId,
                },
                existing,
                this.elementId || undefined,
            );
        } catch (error) {
            this.reportMessage(
                `Cannot auto-select a Part Studio: ${error instanceof Error ? error.message : String(error)} Choose the Part Studio target manually.`,
                'warning',
                'run',
            );
            return undefined;
        }

        switch (result.status) {
            case 'use-existing':
                return result.target;
            case 'use-auto': {
                const stored = this.setPartStudioTarget(result.target);
                const name = result.element.name != null && result.element.name !== ''
                    ? ` "${result.element.name}"`
                    : '';
                this.reportMessage(
                    result.staleExisting
                        ? `Ignored the stale stored Part Studio target and auto-selected the single Part Studio${name} (${stored.eid}) in the active document as the run target.`
                        : `Auto-selected the single Part Studio${name} (${stored.eid}) in the active document as the run target.`,
                    'info',
                    'run',
                );
                return stored;
            }
            case 'prompt': {
                if (result.staleExisting) {
                    this.partStudioTargets.clear();
                    this.reportMessage(
                        'Ignored the stale stored Part Studio target: it does not belong to the active document/workspace.',
                        'warning',
                        'run',
                    );
                }
                if (result.auto.status === 'none') {
                    this.reportMessage(
                        'No Part Studio found in the active document (0 found); choose the Part Studio target manually.',
                        'warning',
                        'run',
                    );
                } else {
                    const list = result.auto.elements.map((el) => `${el.name ?? el.id} (${el.id})`).join(', ');
                    this.reportMessage(
                        `${result.auto.count} Part Studios found in the active document (${list}); choose which one to run into.`,
                        'warning',
                        'run',
                    );
                }
                return undefined;
            }
        }
    }

    /**
     * Insert the generated feature into the configured Part Studio (#2).
     *
     * `feature` is what `describeGeneratedFeature()` produced from the graph:
     * the feature type, a display name and a value per declared parameter. The
     * namespace is resolved from the Feature Studio target, never from the Part
     * Studio target, and every failure is reported through `reportMessage()`.
     */
    public async insertPartStudioFeature(feature: FeatureInsertion): Promise<InsertOutcome> {
        // #74: validate/resolve the target against the active document first,
        // so a stale persisted target can never be inserted into. When the
        // resolution fails (zero/multiple Part Studios) the inserter reports
        // its own "no target" failure and nothing is inserted.
        await this.resolveSinglePartStudioTarget();
        const inserter = new PartStudioFeatureInserter({
            partStudioApi: this.onshape?.partStudioApi,
            featureStudioApi: this.onshape?.featureStudioApi,
            documentApi: this.onshape?.documentApi,
            getDefiningTarget: () => this.getFeatureStudioTarget(),
            getConsumerTarget: () => this.getPartStudioTarget(),
            insertedFeatures: this.insertedFeatures,
            // The inserter's per-step messages stay parent-frame bubbles (#1's
            // path); the *outcome* is recorded once, below, as a typed run entry
            // so #4's panel gets the source tag and the detail block without
            // duplicate lines for the same event.
            notify: (message) => this.clientMessaging?.showMessageBubble(message),
        });
        const outcome = await inserter.insert(feature);
        this.reportInsertOutcome(outcome);
        return outcome;
    }

    public startVueApp(developerMode: boolean = false): void {
        this.developerMode = developerMode;
        this.clientMessaging?.setDeveloperMode(developerMode);
        const tryMount = () => {
            if (!document.getElementById('app')) {
                requestAnimationFrame(tryMount);
                return;
            }
            const vueApp = createApp(AppRoot);

            vueApp.provide('app', this);
            vueApp.provide('developerMode', developerMode);
            vueApp.directive('tooltip', tooltipDirective);


            vueApp.mount('#app');
            // Wave 3a: startup succeeded — drop the boot status pill.
            document.getElementById('boot-status')?.remove();

            // this.messaging.showMessageBubble("App initialized")
        };
        tryMount();
    }

    public getStandardLibrary(): Promise<void> {
        return new Promise((resolve, reject) => {
            this.onshape.documentApi.getDocument({ did: STD.DOCUMENT_ID }).then((res) => {
                if (res == null || res?.defaultWorkspace?.id == null) {
                    resolve(undefined);
                    return;
                }
                this.onshape.featureStudioApi.getFeatureStudioSpecs({
                    did: STD.DOCUMENT_ID,
                    wvm: 'w',
                    wvmid: res.defaultWorkspace.id,
                    eid: '6e648f0784c53a069512657b'
                }).then((res) => {
                    console.log(res);
                })
            })
        })
    }

    /**
     * DR-001: check a loaded graph for nodes that depend on a live selection.
     *
     * Called after deserializing a graph (#6 wires Save/Open). The schema-v1
     * writer never persists a selection, so this is a guard against documents
     * that arrive some other way — hand-edited, written by an older build, or by
     * a future change that starts persisting one. Each finding is shown once as a
     * message bubble, and the messages are returned for the caller/log.
     */
    public checkGraphForLiveSelection(graph: unknown): string[] {
        const warnings = describeLiveSelectionDependencies(graph);
        for (const warning of warnings) {
            // Also in the panel; the deduplication lives in the guard, so this
            // loop can only ever see each finding once.
            this.reportMessage(warning, 'warning', 'editor');
        }
        return warnings;
    }
}