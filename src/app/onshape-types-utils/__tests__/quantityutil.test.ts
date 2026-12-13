import { describe, expect, it } from 'vitest';

import { QuantityUtil } from '../quantityutil';

describe('QuantityUtil.getText', () => {
    it('formats a known unit with its short symbol', () => {
        expect(QuantityUtil.getText({ value: 0.005, units: 'meter' })).toBe('0.005 m');
        expect(QuantityUtil.getText({ value: 45, units: 'degree' })).toBe('45 deg');
    });

    it('never renders the literal string "undefined" for missing or unknown units', () => {
        expect(QuantityUtil.getText({ value: 0, units: undefined } as never)).toBe('0');
        expect(QuantityUtil.getText({ value: 0, units: 'furlong' } as never)).toBe('0');
    });

    it('returns an empty value for a missing quantity object', () => {
        expect(QuantityUtil.getText(undefined as never)).toBe('');
    });

    it('millimeter is the canonical identifier (not the milimeter typo)', () => {
        expect(QuantityUtil.getText({ value: 1, units: 'millimeter' })).toBe('1 mm');
        expect(QuantityUtil.getValue('1 mm')).toEqual({ value: 1, units: 'millimeter' });
        expect(QuantityUtil.getValue('2.5 millimeter')).toEqual({ value: 2.5, units: 'millimeter' });
    });

    it('legacy milimeter values from saved graphs still read and normalize', () => {
        expect(QuantityUtil.getText({ value: 1, units: 'milimeter' })).toBe('1 mm');
        expect(QuantityUtil.getValue('1 milimeter')).toEqual({ value: 1, units: 'millimeter' });
    });
});
