/**
 * LaTeX-subset parser for MathLive read-back (issue #21 follow-up).
 *
 * The structured editor widget (MathLive <math-field>) has no MathJSON
 * output format for editable fields; its wire format is LaTeX. Seeding
 * uses our own AST -> LaTeX emitter (`./latex`), and this parser turns the
 * widget's LaTeX back into an AST:
 *
 *   AST --toLatex--> LaTeX --(MathLive edits)--> LaTeX --parseLatex--> AST
 *
 * It accepts the subset both sides produce: numbers (with `\mathrm{unit}`
 * quantity suffixes), identifiers, `+ - * / % ^` (with `\cdot`/`\times` and
 * implicit multiplication), comparisons (`=`, `\ne`, `\le`, `\ge`, `\sim`),
 * `\frac`, `\sqrt`, `\left( \right)` groups, function commands
 * (`\sin`, `\arcsin`, `\log`, `\operatorname{atan2}`, ...), `\lvert..\rvert`,
 * subscripts (`v_{1}`, `v_1`), `\pi`, `bmatrix` arrays, spacing commands
 * and `{}` grouping.
 *
 * Anything else — unknown commands, `\placeholder{}` fragments (mid-typing
 * empty slots), `\text{...}`, nth roots, multi-row matrices — returns null
 * rather than throwing: the caller keeps the last convertible source,
 * exactly like the MathJSON bridge did.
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

const ZERO_SPAN: Span = { start: 0, end: 0 };

class Fragment extends Error {}

const COMPARISON_COMMANDS: Readonly<Record<string, BinaryNode['operator']>> = {
    ne: '!=',
    le: '<=',
    ge: '>=',
    sim: '~',
    approx: '~',
};

const FUNCTION_COMMANDS: Readonly<Record<string, string>> = {
    sin: 'sin',
    cos: 'cos',
    tan: 'tan',
    arcsin: 'asin',
    arccos: 'acos',
    arctan: 'atan',
    log: 'log',
    exp: 'exp',
    ln: 'log',
};

const SPACING_COMMANDS = new Set(['', ',', ';', ':', '!', 'quad', 'qquad', 'enspace', 'thinspace']);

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
    return { kind: 'identifier', name, span: ZERO_SPAN };
}

function binaryNode(operator: BinaryNode['operator'], left: MathExprNode, right: MathExprNode): BinaryNode {
    return { kind: 'binary', operator, left, right, span: ZERO_SPAN };
}

/**
 * Parse the LaTeX subset. Returns null for incomplete/unsupported input
 * (the caller keeps the last good source). Never throws.
 */
export function parseLatexSubset(latex: string): MathExprNode | null {
    try {
        const parser = new LatexParser(latex);
        const node = parser.parseExpression();
        parser.skipSpacing();
        return parser.atEnd() ? node : null;
    } catch {
        return null;
    }
}

class LatexParser {
    private pos = 0;

    constructor(private readonly text: string) {}

    atEnd(): boolean {
        return this.pos >= this.text.length;
    }

    private peek(): string {
        return this.text[this.pos] ?? '';
    }

    private startsWith(s: string): boolean {
        return this.text.startsWith(s, this.pos);
    }

    /** Skip whitespace and spacing commands (`\,`, `\;`, `\quad`, ...). */
    skipSpacing(): void {
        for (;;) {
            const ch = this.peek();
            if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '~') {
                this.pos += 1;
                continue;
            }
            if (ch === '\\') {
                const save = this.pos;
                this.pos += 1;
                const name = this.readCommandName();
                if (SPACING_COMMANDS.has(name)) continue;
                this.pos = save;
                return;
            }
            return;
        }
    }

    /** Read a command name after a consumed backslash (letters or one symbol). */
    private readCommandName(): string {
        const ch = this.peek();
        if (/[A-Za-z]/.test(ch)) {
            const start = this.pos;
            while (/[A-Za-z]/.test(this.peek())) this.pos += 1;
            return this.text.slice(start, this.pos);
        }
        if (ch === '') throw new Fragment('dangling backslash');
        this.pos += 1;
        return ch;
    }

    /** If the next token is `\name`, consume and return name; else null. */
    private tryCommand(): string | null {
        this.skipSpacing();
        if (this.peek() !== '\\') return null;
        const save = this.pos;
        this.pos += 1;
        const name = this.readCommandName();
        if (SPACING_COMMANDS.has(name)) return this.tryCommand();
        this.pos = save + 1;
        return this.readCommandName();
    }

    private expectChar(ch: string): void {
        this.skipSpacing();
        if (this.peek() !== ch) throw new Fragment(`expected ${ch}`);
        this.pos += 1;
    }

    parseExpression(): MathExprNode {
        return this.parseComparison();
    }

    private parseComparison(): MathExprNode {
        let left = this.parseAdditive();
        for (;;) {
            this.skipSpacing();
            const ch = this.peek();
            if (ch === '=') {
                this.pos += 1;
                left = binaryNode('==', left, this.parseAdditive());
                continue;
            }
            if (ch === '<' || ch === '>') {
                this.pos += 1;
                const eq = this.peek() === '=';
                if (eq) this.pos += 1;
                left = binaryNode(ch === '<' ? (eq ? '<=' : '<') : eq ? '>=' : '>', left, this.parseAdditive());
                continue;
            }
            if (ch === '\\') {
                const save = this.pos;
                this.pos += 1;
                const name = this.readCommandName();
                // Our LaTeX emitter writes `~` as `\mathbin{\sim}`; accept
                // the bare `\sim` and the wrapped form alike.
                let op = COMPARISON_COMMANDS[name];
                if (op == null && name === 'mathbin') {
                    this.skipSpacing();
                    if (this.peek() === '{') {
                        this.pos += 1;
                        this.skipSpacing();
                        if (this.startsWith('\\sim')) {
                            this.pos += '\\sim'.length;
                            op = '~';
                        }
                    }
                }
                if (op != null) {
                    this.skipSpacing();
                    if (op === '~' && this.peek() === '}') this.pos += 1;
                    left = binaryNode(op, left, this.parseAdditive());
                    continue;
                }
                this.pos = save;
            }
            return left;
        }
    }

    private parseAdditive(): MathExprNode {
        let left = this.parseMultiplicative();
        for (;;) {
            this.skipSpacing();
            const ch = this.peek();
            if (ch === '+' || ch === '-') {
                this.pos += 1;
                left = binaryNode(ch, left, this.parseMultiplicative());
                continue;
            }
            return left;
        }
    }

    private parseMultiplicative(): MathExprNode {
        let left = this.parseUnary();
        for (;;) {
            this.skipSpacing();
            const ch = this.peek();
            if (ch === '*' || ch === '/' || ch === '%') {
                this.pos += 1;
                left = binaryNode(ch, left, this.parseUnary());
                continue;
            }
            if (ch === '\\') {
                const save = this.pos;
                this.pos += 1;
                const name = this.readCommandName();
                if (name === 'cdot' || name === 'times') {
                    left = binaryNode('*', left, this.parseUnary());
                    continue;
                }
                if (name === 'div') {
                    left = binaryNode('/', left, this.parseUnary());
                    continue;
                }
                this.pos = save;
                // Not an operator: implicit multiplication (below).
            }
            if (this.startsFactor()) {
                left = binaryNode('*', left, this.parseUnary());
                continue;
            }
            return left;
        }
    }

    /** Can a factor start here (implicit multiplication trigger)? */
    private startsFactor(): boolean {
        this.skipSpacing();
        const ch = this.peek();
        if (ch === '') return false;
        if (/[0-9A-Za-z]/.test(ch)) return true;
        if (ch === '(' || ch === '{') return true;
        if (ch === '\\') {
            const save = this.pos;
            this.pos += 1;
            let name = '';
            try {
                name = this.readCommandName();
            } catch {
                this.pos = save;
                return false;
            }
            this.pos = save;
            return (
                name === 'frac' ||
                name === 'sqrt' ||
                name === 'left' ||
                name === 'lvert' ||
                name === 'pi' ||
                name === 'operatorname' ||
                name === 'begin' ||
                name in FUNCTION_COMMANDS
            );
        }
        return false;
    }

    private parseUnary(): MathExprNode {
        this.skipSpacing();
        const ch = this.peek();
        if (ch === '-') {
            this.pos += 1;
            const operand = this.parseUnary();
            const unary: UnaryNode = { kind: 'unary', operator: '-', operand, span: ZERO_SPAN };
            return unary;
        }
        if (ch === '+') {
            this.pos += 1;
            return this.parseUnary();
        }
        return this.parsePower();
    }

    private parsePower(): MathExprNode {
        const base = this.parsePostfix();
        this.skipSpacing();
        if (this.peek() === '^') {
            this.pos += 1;
            const exponent = this.parseSuperscriptArgument();
            return binaryNode('^', base, exponent);
        }
        return base;
    }

    /** After `^`: a braced group, a command, or a single primary token. */
    private parseSuperscriptArgument(): MathExprNode {
        this.skipSpacing();
        if (this.peek() === '{') return this.parseBraced();
        return this.parsePostfix();
    }

    private parsePostfix(): MathExprNode {
        let node = this.parsePrimary();
        for (;;) {
            this.skipSpacing();
            if (this.peek() !== '_') return node;
            this.pos += 1;
            this.skipSpacing();
            const index = this.peek() === '{' ? this.parseBraced() : this.parsePrimary();
            const indexed: IndexNode = { kind: 'index', target: node, index, span: ZERO_SPAN };
            node = indexed;
        }
    }

    private parseBraced(): MathExprNode {
        this.expectChar('{');
        const inner = this.parseExpression();
        this.expectChar('}');
        return inner;
    }

    /** `\left( ... \right)` / `\left[ ... \right]` / plain `( ... )` group. */
    private parseGroup(open: string, close: string): MathExprNode {
        this.expectChar('(' === open ? '(' : '[');
        const inner = this.parseExpression();
        this.skipSpacing();
        if (this.startsWith('\\right')) {
            this.pos += '\\right'.length;
            this.skipSpacing();
            const c = this.peek();
            if (c === ')' || c === ']' || c === '|') this.pos += 1;
            else if (c === '.') this.pos += 1;
            else throw new Fragment('bad \\right');
        } else if (this.peek() === close) {
            this.pos += 1;
        } else {
            throw new Fragment('unclosed group');
        }
        return inner;
    }

    private parsePrimary(): MathExprNode {
        this.skipSpacing();
        const ch = this.peek();
        if (ch === '') throw new Fragment('unexpected end');
        if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(this.text[this.pos + 1] ?? ''))) {
            return this.parseNumber();
        }
        if (/[A-Za-z]/.test(ch)) {
            const start = this.pos;
            while (/[A-Za-z]/.test(this.peek())) this.pos += 1;
            return identifierNode(this.text.slice(start, this.pos));
        }
        if (ch === '(') {
            this.pos += 1;
            const inner = this.parseExpression();
            this.expectChar(')');
            return inner;
        }
        if (ch === '{') return this.parseBraced();
        if (ch === '\\') return this.parseCommand();
        throw new Fragment(`unexpected ${JSON.stringify(ch)}`);
    }

    private parseNumber(): MathExprNode {
        const start = this.pos;
        while (/[0-9]/.test(this.peek())) this.pos += 1;
        if (this.peek() === '.' && /[0-9]/.test(this.text[this.pos + 1] ?? '')) {
            this.pos += 1;
            while (/[0-9]/.test(this.peek())) this.pos += 1;
        }
        if ((this.peek() === 'e' || this.peek() === 'E') && /[0-9+\-]/.test(this.text[this.pos + 1] ?? '')) {
            // Exponent only when the following identifier is not glued on
            // (e.g. `2e` is 2 * e, not an exponent fragment).
            const after = this.text[this.pos + 1] ?? '';
            if (/[0-9]/.test(after) || ((after === '+' || after === '-') && /[0-9]/.test(this.text[this.pos + 2] ?? ''))) {
                this.pos += 1;
                if (this.peek() === '+' || this.peek() === '-') this.pos += 1;
                while (/[0-9]/.test(this.peek())) this.pos += 1;
            }
        }
        const raw = this.text.slice(start, this.pos);
        const value = Number(raw);
        if (!Number.isFinite(value)) throw new Fragment('bad number');
        // Quantity suffix: `\mathrm{millimeter}` (seeded form) or a bare
        // unit word (`5 millimeter` typed in the field).
        const save = this.pos;
        this.skipSpacing();
        if (this.startsWith('\\mathrm')) {
            this.pos += '\\mathrm'.length;
            this.skipSpacing();
            if (this.peek() === '{') {
                this.pos += 1;
                const unitStart = this.pos;
                while (this.peek() !== '}' && this.peek() !== '') this.pos += 1;
                const unitText = this.text.slice(unitStart, this.pos).trim();
                this.expectChar('}');
                const unit = canonicalUnit(unitText);
                if (unit != null) return numberNode(value, unit);
            }
            this.pos = save;
            return numberNode(value);
        }
        if (/[A-Za-z]/.test(this.peek())) {
            const unitStart = this.pos;
            while (/[A-Za-z]/.test(this.peek())) this.pos += 1;
            const unit = canonicalUnit(this.text.slice(unitStart, this.pos));
            if (unit != null) return numberNode(value, unit);
            this.pos = save;
        }
        return numberNode(value);
    }

    private parseCommand(): MathExprNode {
        this.pos += 1; // backslash
        const name = this.readCommandName();
        switch (name) {
            case 'frac':
            case 'dfrac':
            case 'tfrac': {
                const num = this.parseBraced();
                const den = this.parseBraced();
                return binaryNode('/', num, den);
            }
            case 'sqrt': {
                this.skipSpacing();
                if (this.peek() === '[') throw new Fragment('nth root unsupported');
                const arg = this.parseBracedOrPrimary();
                const call: CallNode = { kind: 'call', name: 'sqrt', args: [arg], span: ZERO_SPAN };
                return call;
            }
            case 'left': {
                this.skipSpacing();
                const open = this.peek();
                if (open === '(' || open === '[') return this.parseGroup(open, open === '(' ? ')' : ']');
                if (open === '|') {
                    this.pos += 1;
                    const inner = this.parseExpression();
                    this.skipSpacing();
                    if (!this.startsWith('\\right')) throw new Fragment('unclosed \\lvert');
                    this.pos += '\\right'.length;
                    this.skipSpacing();
                    if (this.peek() === '|') this.pos += 1;
                    const call: CallNode = { kind: 'call', name: 'abs', args: [inner], span: ZERO_SPAN };
                    return call;
                }
                throw new Fragment('bad \\left');
            }
            case 'lvert': {
                const inner = this.parseExpression();
                this.skipSpacing();
                if (!this.startsWith('\\rvert')) throw new Fragment('unclosed \\lvert');
                this.pos += '\\rvert'.length;
                const call: CallNode = { kind: 'call', name: 'abs', args: [inner], span: ZERO_SPAN };
                return call;
            }
            case 'pi':
                return identifierNode('PI');
            case 'operatorname': {
                this.skipSpacing();
                if (this.peek() !== '{') throw new Fragment('bad operatorname');
                this.pos += 1;
                const start = this.pos;
                while (/[A-Za-z0-9]/.test(this.peek())) this.pos += 1;
                const fn = this.text.slice(start, this.pos);
                this.expectChar('}');
                return this.parseCallArguments(fn);
            }
            case 'begin':
                return this.parseMatrix();
            case 'placeholder':
            case 'text':
            case 'boxed':
                throw new Fragment('fragment');
            default: {
                const fn = FUNCTION_COMMANDS[name];
                if (fn != null) return this.parseCallArguments(fn);
                throw new Fragment(`unsupported command \\${name}`);
            }
        }
    }

    private parseBracedOrPrimary(): MathExprNode {
        this.skipSpacing();
        return this.peek() === '{' ? this.parseBraced() : this.parsePrimary();
    }

    /**
     * Function arguments: a `\left( a, b \right)` group (comma-split), a
     * plain `( a, b )` group, or one bare primary (`\sin x`).
     */
    private parseCallArguments(fn: string): MathExprNode {
        this.skipSpacing();
        let args: MathExprNode[];
        if (this.startsWith('\\left')) {
            this.pos += '\\left'.length;
            this.skipSpacing();
            const open = this.peek();
            if (open !== '(' && open !== '[') throw new Fragment('bad call group');
            this.pos += 1;
            args = this.parseArgumentList(open === '(' ? ')' : ']');
        } else if (this.peek() === '(') {
            this.pos += 1;
            args = this.parseArgumentList(')');
        } else {
            args = [this.parsePostfix()];
        }
        const call: CallNode = { kind: 'call', name: fn, args, span: ZERO_SPAN };
        return call;
    }

    private parseArgumentList(close: string): MathExprNode[] {
        const args: MathExprNode[] = [];
        this.skipSpacing();
        if (this.peek() === close) {
            this.pos += 1;
            return args;
        }
        for (;;) {
            args.push(this.parseExpression());
            this.skipSpacing();
            if (this.peek() === ',') {
                this.pos += 1;
                continue;
            }
            if (this.startsWith('\\right')) {
                this.pos += '\\right'.length;
                this.skipSpacing();
                const c = this.peek();
                if (c === ')' || c === ']' || c === '.') this.pos += 1;
                else throw new Fragment('bad \\right in call');
                return args;
            }
            if (this.peek() === close) {
                this.pos += 1;
                return args;
            }
            throw new Fragment('bad argument list');
        }
    }

    private parseMatrix(): MathExprNode {
        this.skipSpacing();
        if (this.peek() !== '{') throw new Fragment('bad begin');
        this.pos += 1;
        const start = this.pos;
        while (/[A-Za-z]/.test(this.peek())) this.pos += 1;
        const env = this.text.slice(start, this.pos);
        this.expectChar('}');
        if (env !== 'bmatrix' && env !== 'matrix' && env !== 'vmatrix') {
            throw new Fragment(`unsupported environment ${env}`);
        }
        const elements: MathExprNode[] = [];
        for (;;) {
            this.skipSpacing();
            if (this.startsWith('\\end')) break;
            elements.push(this.parseExpression());
            this.skipSpacing();
            if (this.peek() === '&') {
                this.pos += 1;
                continue;
            }
            if (this.startsWith('\\\\')) {
                throw new Fragment('multi-row matrix unsupported');
            }
            break;
        }
        this.skipSpacing();
        if (!this.startsWith('\\end')) throw new Fragment('unclosed matrix');
        this.pos += '\\end'.length;
        this.skipSpacing();
        if (this.peek() === '{') {
            this.pos += 1;
            while (/[A-Za-z]/.test(this.peek())) this.pos += 1;
            this.expectChar('}');
        }
        return { kind: 'array', elements, span: ZERO_SPAN };
    }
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
