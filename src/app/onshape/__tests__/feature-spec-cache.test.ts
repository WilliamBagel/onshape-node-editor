import { describe, expect, it } from 'vitest';
import {
    cachedProvenanceForEid,
    featureSpecCache,
    withCachedProvenance,
} from '../feature-spec-cache';
import { toFeatureSpecReference } from '../../rete/serialization/graph-schema-types';
import type { BTFeatureSpec129 } from 'onshape-typescript-fetch';

/**
 * Cache provenance (#103/L4): spec namespaces carry only eid+microversion,
 * so serialized refs and generated imports get their document/workspace
 * from the committed cache's fetch provenance — but only on an exact eid
 * match, never by guessing for foreign elements.
 */
describe('cachedProvenanceForEid', () => {
    const cube = featureSpecCache.specs['cube'];

    it('resolves the committed cache provenance for a cached element', () => {
        expect(cube).toBeDefined();
        const provenance = cachedProvenanceForEid(cube.eid);
        expect(provenance).toEqual({
            did: featureSpecCache.sourceDid,
            wvm: 'w',
            wvmid: featureSpecCache.wvmid,
        });
    });

    it('returns undefined for unknown, empty, or null eids', () => {
        expect(cachedProvenanceForEid('000000000000000000000000')).toBeUndefined();
        expect(cachedProvenanceForEid('')).toBeUndefined();
        expect(cachedProvenanceForEid(null)).toBeUndefined();
        expect(cachedProvenanceForEid(undefined)).toBeUndefined();
    });
});

describe('withCachedProvenance', () => {
    const cube = featureSpecCache.specs['cube'];

    it('fills null document fields on an eid match', () => {
        const ref = withCachedProvenance({
            did: null, wvm: null, wvmid: null,
            eid: cube.eid, featureType: 'cube', microversion: cube.microversion,
        });
        expect(ref.did).toBe(featureSpecCache.sourceDid);
        expect(ref.wvm).toBe('w');
        expect(ref.wvmid).toBe(featureSpecCache.wvmid);
    });

    it('leaves refs that already carry a document untouched', () => {
        const ref = withCachedProvenance({
            did: 'some-other-doc', wvm: 'w', wvmid: 'some-ws',
            eid: cube.eid, featureType: 'cube', microversion: cube.microversion,
        });
        expect(ref.did).toBe('some-other-doc');
        expect(ref.wvmid).toBe('some-ws');
    });
});

describe('toFeatureSpecReference provenance', () => {
    it('enriches a cached cube namespace with its defining document', () => {
        const cube = featureSpecCache.specs['cube'];
        const spec = {
            featureType: 'cube',
            namespace: `e${cube.eid}::m${cube.microversion}`,
        } as unknown as BTFeatureSpec129;
        const ref = toFeatureSpecReference(spec);
        expect(ref.did).toBe(featureSpecCache.sourceDid);
        expect(ref.wvmid).toBe(featureSpecCache.wvmid);
        expect(ref.eid).toBe(cube.eid);
    });

    it('foreign namespaces keep null document fields (no invented provenance)', () => {
        const spec = {
            featureType: 'mine',
            namespace: 'eABC123::mXYZ789',
        } as unknown as BTFeatureSpec129;
        const ref = toFeatureSpecReference(spec);
        expect(ref.did).toBeNull();
        expect(ref.wvmid).toBeNull();
        expect(ref.eid).toBe('ABC123');
    });
});
