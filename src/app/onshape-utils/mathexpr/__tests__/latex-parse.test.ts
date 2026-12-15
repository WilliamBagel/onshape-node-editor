import { describe, expect, it } from 'vitest';
import { parseMathExpression } from '../parser';
import { toLatex } from '../latex';
import { parseLatexSubset } from '../latex-parse';

/** Strip spans/raw fields (editor round-trip equality is about tree shape). */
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

describe('parseLatexSubset', () => {
    it('round-trips our own LaTeX emitter output', () => {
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
            'abs(x)',
            '5 mm + 2 inch',
        ];
        for (const source of sources) {
            const ast = parseMathExpression(source);
            const latex = toLatex(ast);
            const back = parseLatexSubset(latex);
            expect(back, `${source} via ${latex}`).not.toBeNull();
            expect(stripSpans(back), `${source} via ${latex}`).toEqual(stripSpans(ast));
        }
    });

    it('accepts MathLive-emitted forms', () => {
        expect(stripSpans(parseLatexSubset('\\sin\\left(x\\right)'))).toEqual(
            stripSpans(parseMathExpression('sin(x)')),
        );
        expect(stripSpans(parseLatexSubset('\\frac{x}{y+1}'))).toEqual(
            stripSpans(parseMathExpression('x / (y + 1)')),
        );
        expect(stripSpans(parseLatexSubset('5mm'))).toEqual(
            stripSpans(parseMathExpression('5 mm')),
        );
        expect(stripSpans(parseLatexSubset('2x'))).toEqual(
            stripSpans(parseMathExpression('2 * x')),
        );
        expect(stripSpans(parseLatexSubset('\\operatorname{atan2}\\left(y,x\\right)'))).toEqual(
            stripSpans(parseMathExpression('atan2(y, x)')),
        );
        expect(stripSpans(parseLatexSubset('v_1'))).toEqual(
            stripSpans(parseMathExpression('v[1]')),
        );
        expect(stripSpans(parseLatexSubset('a \\ne b'))).toEqual(
            stripSpans(parseMathExpression('a != b')),
        );
    });

    it('returns null for fragments and unsupported constructs', () => {
        expect(parseLatexSubset('')).toBeNull();
        expect(parseLatexSubset('\\sqrt{x^{\\placeholder{}}}')).toBeNull();
        expect(parseLatexSubset('\\left(\\placeholder{}\\right)')).toBeNull();
        expect(parseLatexSubset('\\text{hello}')).toBeNull();
        expect(parseLatexSubset('\\sqrt[3]{x}')).toBeNull();
        expect(parseLatexSubset('\\begin{bmatrix} 1 \\\\ 2 \\end{bmatrix}')).toBeNull();
        expect(parseLatexSubset('\\unknowncmd{x}')).toBeNull();
        expect(parseLatexSubset('x +')).toBeNull();
        expect(parseLatexSubset('\\frac{x}{')).toBeNull();
    });
});
