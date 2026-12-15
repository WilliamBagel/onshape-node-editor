import { describe, expect, it } from 'vitest';
import { parseMathExpression } from '../parser';
import { astToMathJson, astToSourceText, mathJsonToAst, type MathJson } from '../mathjson';

/**
 * Strip spans and raw-source fields: editor-built nodes carry zero spans
 * and canonical raw text, while parsed nodes remember the literal source
 * (`5 mm` vs `5 millimeter`, implicit `*`). Round-trip equality is about
 * tree shape and values, not how the user originally typed it.
 */
function stripSpans(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(stripSpans);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
        if (k === 'span' || k === 'raw' || k === 'rawUnit' || k === 'implicit') continue;
        out[k] = stripSpans(v);
    }
    return out;
}

function roundTrip(source: string): MathJson {
    return astToMathJson(parseMathExpression(source));
}

describe('astToMathJson', () => {
    it('maps arithmetic to canonical MathJSON operators', () => {
        expect(roundTrip('a + b')).toEqual(['Add', 'a', 'b']);
        expect(roundTrip('a - b')).toEqual(['Add', 'a', ['Negate', 'b']]);
        expect(roundTrip('a * b')).toEqual(['Mul', 'a', 'b']);
        expect(roundTrip('a / b')).toEqual(['Div', 'a', 'b']);
        expect(roundTrip('a % b')).toEqual(['Mod', 'a', 'b']);
        expect(roundTrip('a ^ b')).toEqual(['Power', 'a', 'b']);
        expect(roundTrip('-x')).toEqual(['Negate', 'x']);
    });

    it('maps quantities, calls, comparisons, arrays and indexing', () => {
        expect(roundTrip('5 millimeter')).toEqual(['Quantity', 5, 'millimeter']);
        expect(roundTrip('sqrt(x)')).toEqual(['sqrt', 'x']);
        expect(roundTrip('atan2(y, x)')).toEqual(['atan2', 'y', 'x']);
        expect(roundTrip('a <= b')).toEqual(['LessThanOrEqual', 'a', 'b']);
        expect(roundTrip('a == b')).toEqual(['Equal', 'a', 'b']);
        expect(roundTrip('[1, 2]')).toEqual(['List', 1, 2]);
        expect(roundTrip('v[1]')).toEqual(['Subscript', 'v', 1]);
        expect(roundTrip('PI')).toEqual('π');
        expect(roundTrip('length * 2 + 5 millimeter')).toEqual([
            'Add',
            ['Mul', 'length', 2],
            ['Quantity', 5, 'millimeter'],
        ]);
    });
});

describe('mathJsonToAst', () => {
    it('round-trips the full expression surface', () => {
        const sources = [
            'a + b',
            'a - b - c',
            'length * 2 + 5 millimeter',
            'sqrt(x^2 + y^2) / PI',
            '-x^2',
            '(-x)^2',
            'sin(30 deg)',
            'atan2(y, x)',
            'a <= b',
            'a ~ b',
            '[1, 2, 3]',
            'v[1]',
            'vector(1, 2, 3)',
            '2 * (x + 1)',
            'x / (y + 1)',
            '2 ^ -3',
            '5 mm + 2 inch',
        ];
        for (const source of sources) {
            const back = mathJsonToAst(roundTrip(source));
            expect(back, source).not.toBeNull();
            expect(stripSpans(back), source).toEqual(stripSpans(parseMathExpression(source)));
        }
    });

    it('folds a typed quantity product back into a quantity node', () => {
        // Typing `5 millimeter` in the field yields Mul[5, "millimeter"].
        const node = mathJsonToAst(['Mul', 5, 'millimeter']);
        expect(node).toMatchObject({ kind: 'number', value: 5, unit: 'millimeter' });
    });

    it('canonicalizes unit aliases from Quantity', () => {
        const node = mathJsonToAst(['Quantity', 5, 'mm']);
        expect(node).toMatchObject({ kind: 'number', value: 5, unit: 'millimeter' });
    });

    it('rejects malformed shapes with null (unknown heads become calls)', () => {
        // Unknown identifier-shaped heads are treated as calls; the node's
        // own compile then reports the unknown function. Truly malformed
        // MathJSON (arity, empty, non-identifier heads) converts to null.
        const call = mathJsonToAst(['Frobnicate', 1]);
        expect(call).toMatchObject({ kind: 'call', name: 'Frobnicate' });
        expect(mathJsonToAst(['Add', 'a'])).toBeNull();
        expect(mathJsonToAst(['Div', 'a'])).toBeNull();
        expect(mathJsonToAst([])).toBeNull();
        expect(mathJsonToAst('')).toBeNull();
        expect(mathJsonToAst(['x y', 1] as unknown as MathJson)).toBeNull();
    });
});

describe('astToSourceText', () => {
    it('emits user-form source (bare identifiers, suffixed units)', () => {
        expect(astToSourceText(parseMathExpression('length * 2 + 5 millimeter'))).toBe(
            'length * 2 + 5 millimeter',
        );
        expect(astToSourceText(parseMathExpression('sqrt(x^2 + y^2) / PI'))).toBe('sqrt(x ^ 2 + y ^ 2) / PI');
    });

    it('re-parses to the same AST', () => {
        const sources = [
            'a - b - c',
            '2 * (x + 1)',
            'x / (y + 1)',
            '2 ^ -3',
            '(-x)^2',
            '[1, 2]',
            'v[1]',
            '5 mm + 2 inch',
        ];
        for (const source of sources) {
            const ast = parseMathExpression(source);
            const text = astToSourceText(ast);
            const reparsed = parseMathExpression(text);
            expect(stripSpans(reparsed), `${source} -> ${text}`).toEqual(stripSpans(ast));
        }
    });
});
