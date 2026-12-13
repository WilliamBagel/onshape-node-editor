import { BTMParameterQuantity147, BTParameterSpecQuantity173 } from "onshape-typescript-fetch";
import { UnitUtil } from "./unitutil";
import { ValueWithUnits, ValueWithUnitsType } from "../onshape-utils/featurescripttypes";

const TYPE_UNITS: { [quantityType: string]: Array<string> } = {
    'LENGTH': [
        'centimeter',
        'foot',
        'inch',
        'meter',
        'millimeter',
        'yard',
    ],
    'ANGLE': [
        'degree',
        'radian'
    ],
    'MASS': [
        'gram',
        'kilogram',
        'ounce',
        'pound'
    ]
}

export class QuantityUtil {

    public static getText(value: ValueWithUnits): string {
        if (value == null || typeof value !== 'object') {
            return '';
        }
        const units = value.units ? UnitUtil.shorten(value.units) : undefined;
        return units == null ? `${value.value}` : `${value.value} ${units}`;
    }

    public static getValue(text: string): ValueWithUnits | undefined {
        if (text === '') {
            return undefined;
        }
        // Accepts typed forms (`1.5 mm`, `-2 inch`) and FeatureScript
        // literal forms (`1.5 * millimeter`, `-2 * mm`).
        const re = /(-?[0-9]+\.?[0-9]*(?:e[+-]?[0-9]+)?)\s*(?:\*\s*)?(\w+)/i;
        const match = re.exec(text);
        if (match == null || match?.length !== 3) {
            return undefined;
        }
        const value = match[1];
        const abr = match[2];
        if (abr) {
            const number = Number(value);
            const units = UnitUtil.extend(abr);
            if (units != null && !isNaN(number)) {
                return {
                    units,
                    value: number
                };
            }
        }
        return undefined;
    }

    public static validate(value: BTMParameterQuantity147, parameterSpec: BTParameterSpecQuantity173): boolean {
        if (parameterSpec.quantityType == null) {
            console.warn("BTParameterSpecQuantity173 missing property 'quantityType'", parameterSpec);
            return false;
        }
        if (value.units == null) {
            console.warn("BTMParameterQuantity147 missing property 'units'", value);
            return false;
        }
        const validUnitsForType = TYPE_UNITS[parameterSpec.quantityType];
        if (validUnitsForType == null) {
            console.error(`Invalid quantity type encountered, ${parameterSpec.quantityType} cannot be found in Quantity Types: ${QuantityUtil.getValidTypes()}`);
            return false;
        }
        const units = validUnitsForType.indexOf(value.units);
        return units == null;
    }
    public static getValidTypes(): string[] {
        return Object.keys(TYPE_UNITS);
    }
}