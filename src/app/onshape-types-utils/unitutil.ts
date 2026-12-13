const UNITS_ABBREVIATE = {
    'centimeter': 'cm',
    'foot': 'ft',
    'inch': 'in',
    'meter': 'm',
    'millimeter': 'mm',
    'yard': 'yd',
    'degree': 'deg',
    'radian': 'rad',
    'gram': 'g',
    'kilogram': 'kg',
    'ounce': 'oz',
    'pound': 'lb',
}

/**
 * Legacy misspellings baked into graphs saved before the canonical
 * FeatureScript identifier was used. `milimeter` was produced by the old
 * abbreviation table (`mm` -> `milimeter`, not a FeatureScript unit
 * identifier); graphs carrying it must still generate.
 */
const UNIT_ALIASES: Record<string, string> = {
    'milimeter': 'millimeter',
    // Common abbreviations typed in math expressions; FeatureScript only
    // defines the long-form constants (units.fs), so `1 * mm` must emit
    // as `1 * millimeter`.
    'mm': 'millimeter',
    'cm': 'centimeter',
    'm': 'meter',
    'in': 'inch',
    'ft': 'foot',
    'yd': 'yard',
    'deg': 'degree',
};

const ABBREVIATE_UNITS = Object.keys(UNITS_ABBREVIATE).reduce((ret, key) => {
    ret[UNITS_ABBREVIATE[key]] = key;
    return ret;
}, {});

export class UnitUtil {
    /**
     * Canonical FeatureScript unit identifier for a stored unit string:
     * legacy aliases map to their canonical names, anything else passes
     * through unchanged.
     */
    public static normalize(units: string) {
        return UNIT_ALIASES[units] ?? units;
    }

    public static shorten(units: string) {
        const abr = UNITS_ABBREVIATE[UnitUtil.normalize(units)];
        if (abr == null) {
            return undefined;
        }
        return abr;
    }
    public static extend(abr: string) {
        const aliased = UNIT_ALIASES[abr];
        if (aliased != null) {
            return aliased;
        }
        const unit = ABBREVIATE_UNITS[abr];
        if(unit == null){
            // could have already been a unit
            if(UNITS_ABBREVIATE[abr]){
                return abr;
            }
            return undefined;
        }
        return unit;
    }
}