/**
 * MathExpressionNode (issue #20): a Desmos-style text-first math node.
 *
 * The node owns a plain-text `source` (e.g. `2 * PI * r`). Free variables
 * in the source become named input sockets automatically; builtin
 * constants (`PI`) stay inline and never get a socket. The single
 * `return` output is typed by the compiled expression's inferred type.
 *
 * State is derived, never stored twice: `setSource` re-parses (via #21's
 * `compileMathExpression`), re-syncs sockets, and records diagnostics. A
 * parse/type failure marks the node invalid (`isValid === false`,
 * `validateGraph` refuses the build naming this node) but keeps the source
 * and the last good sockets, so editing never destroys content.
 *
 * Persistence (DR-006): only `source` + variable `bindings` are serialized.
 * Typeset markup, diagnostics and inferred types are re-derived on load.
 */
import { ClassicPreset } from 'rete';
import { OnshapeNode, GraphValidationContext } from './onshapenode';
import { OnshapeSocket } from '../onshapesockets';
import { OnshapeOutput } from '../inputoutput/onshapeoutput';
import { NodeFeaturescriptInfo } from '../../onshape-utils/featurestudiogenerator';
import type { ValueExpression } from '../../onshape-utils/expressioncodegen';
import {
    BUILTIN_CONSTANTS,
    compileMathExpression,
    isKnownFunction,
    toLatex,
    toValueExpression,
    type CompileResult,
    type MathDiagnostic,
    type MathExprNode,
    type Span,
} from '../../onshape-utils/mathexpr';
import { valueTypeLabel, type ValueType } from '../../onshape-utils/valuetypes';
import type {
    SerializedMathExpressionNode,
    SerializedNodeBase,
} from '../serialization/graph-schema-types';

const UNKNOWN: ValueType = { name: 'unknown' };

/** Fallback title of an expanded node that has not been renamed. */
const MATH_EXPRESSION_DEFAULT_TITLE = 'Math expression';

/**
 * The explicit rename. `title` is not on the shared `SerializedMathExpressionNode`
 * schema yet (only source + bindings + literals + collapsed), so it is carried
 * as an optional extra field and only written when a user actually renamed the
 * node — an untouched graph serializes exactly as before.
 */
type SerializedMathExpressionNodeWithTitle = SerializedMathExpressionNode & { title?: string };

/** Free variables of a parsed expression: identifiers minus constants/functions. */
export function freeVariables(ast: MathExprNode): string[] {
    const names: string[] = [];
    const seen = new Set<string>();
    const visit = (node: MathExprNode): void => {
        switch (node.kind) {
            case 'identifier':
                if (!(node.name in BUILTIN_CONSTANTS) && !seen.has(node.name)) {
                    seen.add(node.name);
                    names.push(node.name);
                }
                return;
            case 'unary': visit(node.operand); return;
            case 'binary': visit(node.left); visit(node.right); return;
            case 'call': node.args.forEach(visit); return;
            case 'array': node.elements.forEach(visit); return;
            case 'index': visit(node.target); visit(node.index); return;
            case 'number': return;
        }
    };
    visit(ast);
    return names;
}

export class MathExpressionNode extends OnshapeNode {
    /** Plain-text expression source. The only persisted content (+ bindings). */
    public source = '';
    /** Persisted per-variable type bindings, keyed by variable name. */
    public bindings: Record<string, ValueType> = {};
    /** Diagnostics from the last compile; empty means valid. */
    public diagnostics: MathDiagnostic[] = [];
    /** Free variables of the last successfully compiled source. */
    private sourceVariables: string[] = [];
    /** Collapsed nodes show the typeset expression as their title. */
    public collapsed = false;
    /**
     * Explicit user title (an inline rename), or null when the user has not
     * renamed this node. See `getTitle()` for the precedence against the
     * derived titles.
     */
    private titleOverride: string | null = null;
    private compiled: CompileResult | undefined;
    private outputType: ValueType = UNKNOWN;
    /** Per-variable FeatureScript literals for unconnected inputs (group defaults). */
    private literals: Record<string, string> = {};
    /**
     * Called before an input socket is removed because its variable left the
     * source. Returning `true` defers removal to the callback (the canvas uses
     * this to disconnect the wire first, so a saved graph never names an input
     * that no longer exists).
     */
    public onBeforeInputRemoved: ((node: MathExpressionNode, name: string) => boolean) | null = null;
    /**
     * Called when recompiling changes the `return` socket's value type, so the
     * canvas can retype consumers of this node (connection order must not matter).
     */
    public onReturnTypeChanged: ((node: MathExpressionNode) => void) | null = null;

    constructor(source = '') {
        super('math-expression', source);
        this.addOutput('return', new OnshapeOutput(new OnshapeSocket('return', UNKNOWN), 'return'));
        if (source !== '') this.setSource(source);
    }

    /** Last compile result (undefined before any source is set). */
    public getCompiled(): CompileResult | undefined {
        return this.compiled;
    }

    public get isValid(): boolean {
        return this.diagnostics.length === 0;
    }

    /** Error span for the editor's underline decoration, if any. */
    public get errorSpan(): Span | undefined {
        return this.diagnostics[0]?.span;
    }

    /** Hover message for the error span. */
    public get errorMessage(): string | undefined {
        return this.diagnostics[0]?.message;
    }

    /** Free variables currently exposed as input sockets. */
    public getFreeVariables(): string[] {
        return Object.keys(this.inputs);
    }

    /** Compile, sync sockets, retype the output. Never throws. */
    public setSource(source: string): void {
        const previous = valueTypeLabel(this.outputType);
        this.compileSource(source);
        if (valueTypeLabel(this.outputType) !== previous) {
            this.onReturnTypeChanged?.(this);
        }
    }

    private compileSource(source: string): void {
        this.source = source;
        if (source.trim() === '') {
            this.compiled = undefined;
            this.diagnostics = [];
            this.sourceVariables = [];
            this.syncSockets([]);
            this.retypeOutput(UNKNOWN);
            return;
        }
        const free = guessFreeVariables(source);
        const env: Record<string, ValueType> = {};
        for (const name of free) env[name] = this.bindings[name] ?? UNKNOWN;
        const result = compileMathExpression(source, env);
        this.compiled = result;
        if (result.ok) {
            this.diagnostics = [];
            const names = freeVariables(result.ast);
            this.sourceVariables = names;
            this.syncSockets(names);
            this.retypeOutput(result.valueType);
        } else {
            // Invalid: keep content and last good sockets; only diagnostics change.
            this.diagnostics = result.diagnostics;
        }
    }

    /** LaTeX for the typeset preview/title, or undefined when unparseable. */
    public getLatex(): string | undefined {
        const compiled = this.compiled;
        return compiled?.ok ? toLatex(compiled.ast) : undefined;
    }

    /**
     * Title precedence, highest first:
     *
     *   1. an EXPLICIT user title (inline rename) always wins — the user's
     *      words are never replaced by a derived label;
     *   2. otherwise a collapsed node is titled by its typeset expression
     *      (LaTeX), so a canvas stays readable at a glance;
     *   3. otherwise an expanded node keeps the plain `Math expression` title.
     *
     * Cases 2-3 are the DERIVED fallback, not a second stored title: nothing is
     * persisted for them, so a graph saved before renames existed still titles
     * itself from its source/collapsed state, and clearing an explicit title
     * (a blank rename) returns the node to its derived title instead of
     * leaving it unnamed.
     */
    public getTitle(): string {
        if (this.titleOverride != null) return this.titleOverride;
        if (this.collapsed) return this.getLatex() ?? this.source;
        return MATH_EXPRESSION_DEFAULT_TITLE;
    }

    /**
     * Set (or, with a blank value, clear) the explicit title. Clearing is not
     * the same as renaming to "": it restores the derived title above, so a
     * node never ends up unnamed. The inline editor commits through here
     * (`commitTitleEdit` already keeps the previous title for a blank draft).
     */
    public setTitle(newTitle: unknown): void {
        const value = typeof newTitle === 'string' ? newTitle : newTitle == null ? '' : String(newTitle);
        this.titleOverride = value.trim() === '' ? null : value;
    }

    /** The explicit user title, or null while the title is derived. */
    public getExplicitTitle(): string | null {
        return this.titleOverride;
    }

    public setCollapsed(collapsed: boolean): void {
        this.collapsed = collapsed;
    }

    /**
     * Bind a variable to a value type (persisted; reapplied on recompile).
     * Unknown means "unbound": the connecting producer was untyped, so the
     * key is removed rather than stored as a no-op type.
     */
    public setBinding(name: string, valueType: ValueType): void {
        const previous = this.bindings[name];
        if (valueType.name === 'unknown') {
            if (previous == null) return;
            delete this.bindings[name];
        } else {
            if (previous != null && valueTypeLabel(previous) === valueTypeLabel(valueType)) return;
            this.bindings[name] = valueType;
        }
        this.setSource(this.source);
    }

    /**
     * `connectioncreate` type propagation: bind an input variable to the
     * producer's socket type, then recompile so the `return` socket is
     * retyped (e.g. `x * 2` with a quantity `x` returns ValueWithUnits).
     *
     * The input socket itself stays `unknown` (see `syncSockets`): the
     * binding feeds only the type checker, keeping the input permissive so
     * any producer value the compatibility matrix allows stays connectable.
     */
    public applyConnectedInputType(name: string, sourceType: ValueType | undefined): boolean {
        if (sourceType == null || this.inputs[name] == null) return false;
        const previous = valueTypeLabel(this.outputType);
        this.setBinding(name, sourceType);
        return valueTypeLabel(this.outputType) !== previous;
    }

    /** `connectionremove`: drop the binding once no producer remains. */
    public clearConnectedInputType(name: string): boolean {
        const previous = valueTypeLabel(this.outputType);
        this.setBinding(name, UNKNOWN);
        return valueTypeLabel(this.outputType) !== previous;
    }

    /** The value type currently carried by the `return` socket. */
    public getReturnType(): ValueType {
        return this.outputType;
    }

    /** Set the literal emitted for an unconnected variable (or cleared with `undefined`). */
    public setLiteral(key: string, literal: string | undefined): void {
        if (literal == null) {
            delete this.literals[key];
        } else {
            this.literals[key] = literal;
        }
    }

    public getLiteral(key: string): string | undefined {
        return this.literals[key];
    }

    /** Current literals, for serialization / cloning. */
    public getLiterals(): Record<string, string> {
        return { ...this.literals };
    }

    private syncSockets(free: string[]): void {
        for (const key of Object.keys(this.inputs)) {
            if (!free.includes(key)) {
                // A connected variable that left the source must lose its wire
                // before the socket disappears; the canvas callback owns that
                // asynchronous removal and deletes the input afterwards.
                if (this.onBeforeInputRemoved?.(this, key) === true) continue;
                this.removeInput(key);
            }
        }
        for (const name of free) {
            if (this.inputs[name] == null) {
                // Input sockets stay permissive (`unknown`): the variable's
                // binding only feeds the type checker. Keeping the port
                // untyped means a quantity, a Vector or a plain number all
                // remain connectable; the return socket carries the result.
                this.addInput(name, new ClassicPreset.Input(new OnshapeSocket(name, UNKNOWN), name));
            }
        }
    }

    /** Variables named by the last successfully compiled source. */
    public getSourceVariables(): string[] {
        return [...this.sourceVariables];
    }

    private retypeOutput(valueType: ValueType): void {
        if (valueTypeLabel(valueType) === valueTypeLabel(this.outputType)) return;
        this.outputType = valueType;
        const output = this.outputs['return'];
        if (output == null) {
            this.addOutput('return', new OnshapeOutput(new OnshapeSocket('return', valueType), valueTypeLabel(valueType)));
            return;
        }
        // Reuse the output object: connected target inputs keep a reference to
        // it (`OnshapeInput.connections`), so replacing it would make a later
        // disconnect fail to find the producer and leave a stale binding.
        const label = valueTypeLabel(valueType);
        output.socket = new OnshapeSocket('return', valueType);
        output.label = label;
        if (output instanceof OnshapeOutput) output.setType(label);
    }

    public getVariableSymbols(): string[] {
        return ['return'];
    }

    public getExpressionInfo(context: {
        variableMapping: Record<string, string>;
        inputProducers: Record<string, string>;
    }): ValueExpression | undefined {
        const compiled = this.compiled;
        if (compiled == null || !compiled.ok) return undefined;
        const value = toValueExpression(compiled, { nodeId: this.id, producer: 'math-expression' });
        // Wire producer ids through where a variable socket is connected.
        for (const [key, producer] of Object.entries(context.inputProducers)) {
            if (key in value.inputs) value.inputs[key] = producer;
        }
        // Unconnected variables fall back to a literal when one was set
        // (e.g. a group boundary default), rather than staying an
        // undeclared external identifier.
        for (const key of Object.keys(value.inputs)) {
            if (!(key in context.inputProducers) && this.literals[key] != null) {
                value.inputs[key] = this.literals[key];
            }
        }
        return value;
    }

    public getFeaturescript(_variableMapping: Record<string, string>): string {
        const compiled = this.compiled;
        return compiled?.ok ? compiled.code : '';
    }

    public getFeatureScriptInfo(variableMapping: Record<string, string>): NodeFeaturescriptInfo {
        return { line: this.getFeaturescript(variableMapping), postindent: 0, dependencies: [] };
    }

    public validateGraph(_context: GraphValidationContext): string | null {
        if (this.source.trim() === '') {
            return (
                `Math expression node "${this.getTitle()}" (id "${this.id}") is empty: ` +
                `enter an expression; an empty expression defines no "return" value.`
            );
        }
        if (this.diagnostics.length === 0) return null;
        const first = this.diagnostics[0];
        return `Math expression "${this.source}" is invalid: ${first.message}`;
    }

    public toJSON(): SerializedMathExpressionNodeWithTitle {
        return {
            ...(super.toJSON() as SerializedNodeBase),
            kind: 'math-expression',
            source: this.source,
            ...(Object.keys(this.bindings).length > 0 ? { bindings: { ...this.bindings } } : {}),
            ...(Object.keys(this.literals).length > 0 ? { literals: { ...this.literals } } : {}),
            ...(this.collapsed ? { collapsed: true } : {}),
            // Only an explicit rename is stored; the derived title is rebuilt
            // from source + collapsed on load, so derived titles never go stale.
            ...(this.titleOverride != null ? { title: this.titleOverride } : {}),
        } as SerializedMathExpressionNodeWithTitle;
    }

    public static fromJSON(data: SerializedMathExpressionNodeWithTitle): MathExpressionNode {
        const node = new MathExpressionNode();
        node.bindings = { ...(data.bindings ?? {}) };
        if (data.literals != null) {
            for (const [key, literal] of Object.entries(data.literals)) node.setLiteral(key, literal);
        }
        node.setSource(data.source ?? '');
        node.setCollapsed(data.collapsed ?? false);
        node.applySerializedBase(data);
        // Restore an explicit rename only; without one getTitle() derives from
        // source/collapsed, exactly as it did before renames existed.
        if (data.title != null) node.setTitle(data.title);
        return node;
    }
}

/**
 * Best-effort free-variable guess for the type environment, used before a
 * successful parse exists. Identifiers that are constants or known
 * function names are excluded; on a parse failure the sockets are left
 * untouched, so this only feeds the compiler's environment.
 */
function guessFreeVariables(source: string): string[] {
    const names: string[] = [];
    const seen = new Set<string>();
    for (const match of source.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
        const name = match[0];
        if (name in BUILTIN_CONSTANTS || isKnownFunction(name) || seen.has(name)) continue;
        seen.add(name);
        names.push(name);
    }
    return names;
}
