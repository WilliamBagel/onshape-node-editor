/**
 * Resolver over the committed Standard Library feature-spec cache
 * (`feature-specs.json`, written by `scripts/fetch-feature-specs.mjs`).
 *
 * The cache maps `featureType` to its raw `BTFeatureSpec` plus safe
 * provenance (element id, microversion, source label, fetch time). When a
 * cached spec exists it wins over the factory's generic synthesized spec,
 * so e.g. `chamfer` nodes expose their real `entities`/`radius` inputs
 * instead of a generic definition. When no cached spec exists the resolver
 * returns `undefined` and the caller falls back to the synthesized spec.
 */

import type { BTFeatureSpec129 } from 'onshape-typescript-fetch';
import type { FeatureSpecReference } from '../rete/serialization/graph-schema-types';

import cache from './feature-specs.json';

export interface CachedFeatureSpec {
  featureType: string;
  eid: string;
  microversion: string | null;
  spec: BTFeatureSpec129;
}

export interface FeatureSpecCache {
  version: number;
  source: string;
  sourceDid: string | null;
  wvm: string;
  wvmid: string | null;
  fetchedAt: string | null;
  specs: Record<string, CachedFeatureSpec>;
}

export const featureSpecCache = cache as unknown as FeatureSpecCache;

/**
 * Build a `SpecResolver` over a cache document (pure — tests pass a
 * fixture cache). Matches by `featureType`; when the reference carries an
 * `eid` (deserialized nodes) it must also match the cached element id.
 */
export function makeSpecResolver(cacheDoc: FeatureSpecCache): (ref: FeatureSpecReference) => BTFeatureSpec129 | undefined {
  return (ref) => {
    const cached = cacheDoc?.specs?.[ref.featureType];
    if (cached == null) return undefined;
    if (ref.eid != null && cached.eid != null && ref.eid !== cached.eid) return undefined;
    return cached.spec;
  };
}

/** Resolver over the committed cache, used by the node factory by default. */
export const cachedSpecResolver = makeSpecResolver(featureSpecCache);

/** Document/workspace provenance of the committed cache (where specs were fetched from). */
export interface SpecProvenance {
    did: string;
    wvm: 'w' | 'v' | 'm';
    wvmid: string;
}

/**
 * Provenance for a cached spec element id: the document/workspace the
 * committed cache was fetched from. The cache is the Onshape Standard
 * Library (copied document), so a provenance hit identifies a STD element:
 * generated studios call those features through the `geometry.fs`
 * umbrella import and emit no cross-document dependency for them.
 */
export function cachedProvenanceForEid(eid: string | null | undefined): SpecProvenance | undefined {
    if (eid == null || eid === '') return undefined;
    const { sourceDid, wvm, wvmid, specs } = featureSpecCache;
    if (sourceDid == null || wvmid == null) return undefined;
    for (const cached of Object.values(specs ?? {})) {
        if (cached.eid === eid) {
            return { did: sourceDid, wvm: wvm === 'v' || wvm === 'm' ? wvm : 'w', wvmid };
        }
    }
    return undefined;
}

/** Fill null document fields of a spec reference from cache provenance (eid match). */
export function withCachedProvenance(ref: FeatureSpecReference): FeatureSpecReference {
    if (ref.did != null && ref.wvmid != null) return ref;
    const provenance = cachedProvenanceForEid(ref.eid);
    if (provenance === undefined) return ref;
    return {
        ...ref,
        did: ref.did ?? provenance.did,
        wvm: ref.wvm ?? provenance.wvm,
        wvmid: ref.wvmid ?? provenance.wvmid,
    };
}

/** Feature types present in the committed cache. */
export function cachedFeatureTypes(): string[] {
  return Object.keys(featureSpecCache.specs ?? {});
}

/**
 * True when `eid` is an element of the committed Standard Library spec
 * cache. Such features (cube, chamfer, …) are called through the
 * `onshape/std/geometry.fs` umbrella import; emitting a cross-document
 * `did/wvmid/eid` triple for them would import the same symbols twice
 * under two module instances (duplicate-symbol collisions, M6).
 */
export function isStdCacheEid(eid: string | null | undefined): boolean {
  return cachedProvenanceForEid(eid) !== undefined;
}
