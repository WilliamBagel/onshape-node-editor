/**
 * Onshape standard-library import constants.
 *
 * Generated studios import ONE umbrella module at the generator header
 * version (2960): `onshape/std/geometry.fs` export-imports `common.fs`
 * (feature/units/valueBounds/query/mathUtils/containers/primitives) plus
 * every std feature module (incl. chamfer.fs). This is the form new
 * Feature Studios start with (FsDoc library.html; mirror geometry.fs
 * doc comment) and it covers, in one import: the 2-arg `isLength`
 * predicate + `NONNEGATIVE_LENGTH_BOUNDS` (valueBounds.fs — NOT in
 * units.fs, which has only the 1-arg predicate), vector/transform/
 * containers/math helpers (feature.fs only plain-imports those, which
 * does not re-export them), and the std features cube/chamfer.
 */
export class STD {
    /** Document id of the std-library copy used for palette specs (app.ts). */
    static readonly DOCUMENT_ID = 'fe6ffc0ddd95b29b5a9dd532';
    /** Umbrella std import path emitted by the generator. */
    static readonly GEOMETRY_PATH = 'onshape/std/geometry.fs';
    /** Fallback umbrella when a graph emits no dependencies. */
    static readonly COMMON_PATH = 'onshape/std/common.fs';
    /** Pinned std version — the generator's `FeatureScript 2960;` header. */
    static readonly VERSION = '2960.0';
}