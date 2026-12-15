/**
 * AST <-> MathJSON conversion for the MathLive editor (math-field).
 *
 * The math node's source of truth stays our AST + source text; MathJSON is
 * only the wire format between the structured editor widget and the parser:
 *
 *   AST --astToMathJson--> MathJSON --(MathLive edits)--> MathJSON
 *       --mathJsonToAst--> AST --astToSourceText--> source text
 *
 * Canonical MathJSON forms (MathLive/Cortex):
 * - subtraction is `["Add", a, ["Negate", b]]` (folded back to `-` on return)
 * - division is `["Div", a, b]`, power `["Power", a, b]`, modulo `["Mod", a, b]`
 * - comparisons: Equal / NotEqual / LessThan / LessThanOrEqual /
 *   GreaterThan / GreaterThanOrEqual; our `~` maps to ApproximatelyEqual
 * - calls: `["sqrt", x]`, `["sin", x]`, `["atan2", y, x]`, ...
 * - quantities: `["Quantity", value, unit]`; a `["Mul", number, unitSymbol]`
 *   product is also folded back into a quantity on the way in, because that
 *   is how a user typing `5 millimeter` in the field lands.
 * - arrays: `["List", ...]`, indexing: `["Subscript", target, index]`
 * - the constant PI is the symbol "π" in MathJSON.
 *
 * Unknown operators return null from `mathJsonToAst` (the caller keeps the
 * last convertible source); they never throw across the editor boundary.
 */
import type {
    BinaryNode,
    CallNode,
    IdentifierNode,
    IndexNode,
    MathExprNode,
    NumberNode,
    Span,
    UnaryNode,
} from './ast';
import { formatNumber } from './emitter';
import { canonicalUnit } from './units';

/** JSON value of a MathJSON expression. */
export type MathJson = string | number | MathJson[];

/** Zero span for AST nodes built from the editor (spans are source-relative
 *  diagnostics data; editor-built nodes get real spans when the generated
 *  source text is re-parsed by the node's own compile). */
const ZERO_SPAN: Span = { start: 0, end: 0 };

export function astToMathJson(node: MathExprNode): MathJson {
    switch (node.kind) {
        case 'number':
            return node.unit != null
                ? ['Quantity', node.value, node.unit]
                : node.value;
        case 'identifier':
            return node.name === 'PI' || node.name === 'π' ? 'π' : node.name;
        case 'unary':
            return node.operator === '-' ? ['Negate', astToMathJson(node.operand)] : astToMathJson(node.operand);
        case 'binary':
            return binaryToMathJson(node);
        case 'call':
            return [node.name, ...node.args.map(astToMathJson)];
        case 'array':
            return ['List', ...node.elements.map(astToMathJson)];
        case 'index':
            return ['Subscript', astToMathJson(node.target), astToMathJson(node.index)];
    }
}

const COMPARISON_MATHJSON: Readonly<Record<string, string>> = {
    '==': 'Equal',
    '!=': 'NotEqual',
    '<': 'LessThan',
    '<=': 'LessThanOrEqual',
    '>': 'GreaterThan',
    '>=': 'GreaterThanOrEqual',
};

function binaryToMathJson(node: BinaryNode): MathJson {
    const left = astToMathJson(node.left);
    const right = astToMathJson(node.right);
    switch (node.operator) {
        case '+':
            return ['Add', left, right];
        case '-':
            return ['Add', left, ['Negate', right]];
        case '*':
            return ['Mul', left, right];
        case '/':
            return ['Div', left, right];
        case '%':
            return ['Mod', left, right];
        case '^':
            return ['Power', left, right];
        case '~':
            return ['ApproximatelyEqual', left, right];
        default:
            return [COMPARISON_MATHJSON[node.operator] ?? 'Equal', left, right];
    }
}

const MATHJSON_COMPARISON: Readonly<Record<string, BinaryNode['operator']>> = {
    Equal: '==',
    NotEqual: '!=',
    LessThan: '<',
    LessThanOrEqual: '<=',
    GreaterThan: '>',
    GreaterThanOrEqual: '>=',
};

function numberNode(value: number, unit?: string): NumberNode {
    return {
        kind: 'number',
        value,
        raw: formatNumber(value),
        ...(unit != null ? { unit, rawUnit: unit } : {}),
        span: ZERO_SPAN,
    };
}

function identifierNode(name: string): IdentifierNode {
    return { kind: 'identifier', name: name === 'π' ? 'PI' : name, span: ZERO_SPAN };
}

function binaryNode(operator: BinaryNode['operator'], left: MathExprNode, right: MathExprNode): BinaryNode {
    return { kind: 'binary', operator, left, right, span: ZERO_SPAN };
}

/**
 * MathJSON -> AST. Returns null for anything outside the expression
 * language (unknown operator, wrong arity, non-finite number); the caller
 * keeps the previous source rather than committing a lossy conversion.
 */
export function mathJsonToAst(json: MathJson): MathExprNode | null {
    if (typeof json === 'number') {
        return Number.isFinite(json) ? numberNode(json) : null;
    }
    if (typeof json === 'string') {
        const trimmed = json.trim();
        // MathLive's empty-slot marker (`\placeholder{}`): a mid-typing
        // fragment, not an identifier. Returning null keeps the last
        // convertible source instead of committing a bogus variable.
        if (trimmed === 'placeholder') return null;
        if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
            const value = Number(trimmed);
            return Number.isFinite(value) ? numberNode(value) : null;
        }
        return trimmed !== '' ? identifierNode(trimmed) : null;
    }
    if (!Array.isArray(json) || json.length === 0 || typeof json[0] !== 'string') return null;
    const [op, ...args] = json;
    switch (op) {
        case 'Add': {
            if (args.length < 2) return null;
            let acc = mathJsonToAst(args[0] as MathJson);
            if (acc == null) return null;
            for (let i = 1; i < args.length; i += 1) {
                const part = args[i] as MathJson;
                const sub = mathJsonToAst(part);
                if (sub == null) return null;
                acc = isNegation(part)
                    ? binaryNode('-', acc, (sub as UnaryNode).operand)
                    : binaryNode('+', acc, sub);
            }
            return acc;
        }
        case 'Mul': {
            if (args.length < 2) return null;
            // A typed quantity `5 millimeter` arrives as Mul[number, "millimeter"].
            if (args.length === 2) {
                const quantity = asQuantity(args[0] as MathJson, args[1] as MathJson);
                if (quantity != null) return quantity;
            }
            let acc = mathJsonToAst(args[0] as MathJson);
            if (acc == null) return null;
            for (let i = 1; i < args.length; i += 1) {
                const sub = mathJsonToAst(args[i] as MathJson);
                if (sub == null) return null;
                acc = binaryNode('*', acc, sub);
            }
            return acc;
        }
        case 'Div':
        case 'Mod':
        case 'Power': {
            if (args.length !== 2) return null;
            const left = mathJsonToAst(args[0] as MathJson);
            const right = mathJsonToAst(args[1] as MathJson);
            if (left == null || right == null) return null;
            return binaryNode(op === 'Div' ? '/' : op === 'Mod' ? '%' : '^', left, right);
        }
        case 'Negate': {
            if (args.length !== 1) return null;
            const operand = mathJsonToAst(args[0] as MathJson);
            if (operand == null) return null;
            const unary: UnaryNode = { kind: 'unary', operator: '-', operand, span: ZERO_SPAN };
            return unary;
        }
        case 'Quantity': {
            if (args.length !== 2 || typeof args[1] !== 'string') return null;
            const unit = canonicalUnit(args[1]);
            if (unit == null) return null;
            const value = mathJsonToNumber(args[0] as MathJson);
            return value != null ? numberNode(value, unit) : null;
        }
        case 'List': {
            const elements: MathExprNode[] = [];
            for (const arg of args) {
                const el = mathJsonToAst(arg as MathJson);
                if (el == null) return null;
                elements.push(el);
            }
            return { kind: 'array', elements, span: ZERO_SPAN };
        }
        case 'Subscript': {
            if (args.length !== 2) return null;
            const target = mathJsonToAst(args[0] as MathJson);
            const index = mathJsonToAst(args[1] as MathJson);
            if (target == null || index == null) return null;
            const node: IndexNode = { kind: 'index', target, index, span: ZERO_SPAN };
            return node;
        }
        case 'ApproximatelyEqual': {
            if (args.length !== 2) return null;
            const left = mathJsonToAst(args[0] as MathJson);
            const right = mathJsonToAst(args[1] as MathJson);
            return left != null && right != null ? binaryNode('~', left, right) : null;
        }
        default: {
            if (op in MATHJSON_COMPARISON) {
                if (args.length !== 2) return null;
                const left = mathJsonToAst(args[0] as MathJson);
                const right = mathJsonToAst(args[1] as MathJson);
                return left != null && right != null
                    ? binaryNode(MATHJSON_COMPARISON[op] as BinaryNode['operator'], left, right)
                    : null;
            }
            // Any other head is a function call in our language (sin, sqrt,
            // atan2, vector, ...). Arity/type checks stay with the node's
            // own compile of the regenerated source.
            if (args.length === 0 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(op)) return null;
            const callArgs: MathExprNode[] = [];
            for (const arg of args) {
                const converted = mathJsonToAst(arg as MathJson);
                if (converted == null) return null;
                callArgs.push(converted);
            }
            const call: CallNode = { kind: 'call', name: op, args: callArgs, span: ZERO_SPAN };
            return call;
        }
    }
}

function isNegation(json: MathJson): boolean {
    return Array.isArray(json) && json[0] === 'Negate';
}

function mathJsonToNumber(json: MathJson): number | undefined {
    if (typeof json === 'number') return Number.isFinite(json) ? json : undefined;
    if (typeof json === 'string' && /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(json.trim())) {
        const value = Number(json.trim());
        return Number.isFinite(value) ? value : undefined;
    }
    return undefined;
}

/** `Mul[number, unitSymbol]` (typed quantity) -> quantity node, else null. */
function asQuantity(valueJson: MathJson, unitJson: MathJson): NumberNode | null {
    if (typeof unitJson !== 'string') return null;
    const unit = canonicalUnit(unitJson);
    if (unit == null) return null;
    const value = mathJsonToNumber(valueJson);
    return value != null ? numberNode(value, unit) : null;
}

/**
 * AST -> node source text (the user's own text form: bare identifiers and
 * unit suffixes, e.g. `length * 2 + 5 millimeter`). Mirrors the FeatureScript
 * emitter's precedence so re-parsing yields the same AST, but keeps units
 * suffixed instead of expanded to `5 * millimeter` (which would re-parse
 * `millimeter` as a variable).
 */
export function astToSourceText(node: MathExprNode): string {
    return emitSource(node, 0);
}

const SOURCE_PRECEDENCE: Readonly<Record<string, number>> = {
    '==': 1, '!=': 1, '<': 1, '<=': 1, '>': 1, '>=': 1,
    '+': 2, '-': 2, '~': 2,
    '*': 3, '/': 3, '%': 3,
    '^': 5,
};

function sourcePrecedenceOf(node: MathExprNode): number {
    switch (node.kind) {
        case 'number':
            return node.unit != null ? 3 : 7;
        case 'binary':
            return SOURCE_PRECEDENCE[node.operator] ?? 7;
        case 'unary':
            return 4;
        case 'index':
            return 6;
        default:
            return 7;
    }
}

function emitSource(node: MathExprNode, contextPrecedence: number): string {
    const precedence = sourcePrecedenceOf(node);
    let text: string;
    switch (node.kind) {
        case 'number':
            text = node.unit != null ? `${formatNumber(node.value)} ${node.unit}` : formatNumber(node.value);
            break;
        case 'identifier':
            text = node.name;
            break;
        case 'unary': {
            const operand = emitSource(node.operand, 5);
            text = node.operator === '-' ? `-${operand}` : `+${operand}`;
            break;
        }
        case 'binary': {
            if (node.operator === '^') {
                const left = emitSource(node.left, 6);
                const right = emitSource(node.right, 4);
                text = `${left} ^ ${right}`;
            } else {
                const left = emitSource(node.left, precedence);
                const right = emitSource(node.right, precedence + 1);
                text = `${left} ${node.operator} ${right}`;
            }
            break;
        }
        case 'call':
            text = `${node.name}(${node.args.map((arg) => emitSource(arg, 0)).join(', ')})`;
            break;
        case 'array':
            text = `[${node.elements.map((el) => emitSource(el, 0)).join(', ')}]`;
            break;
        case 'index':
            text = `${emitSource(node.target, 6)}[${emitSource(node.index, 0)}]`;
            break;
    }
    return precedence < contextPrecedence ? `(${text})` : text;
}
