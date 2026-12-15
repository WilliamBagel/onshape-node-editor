import { BTFeatureSpec129, BTMParameterQuantity147, BTParameterSpec6, BTParameterSpecEnum171, BTParameterSpecQuantity173, BTParameterVisibilityCondition177, BTParameterVisibilityLogical178, BTParameterVisibilityOnEqual180 } from 'onshape-typescript-fetch';
import { ClassicPreset } from 'rete';
import { OnshapeInput } from './onshapeinput';
import { OnshapeSocket } from '../onshapesockets';
import { BooleanType, EnumType, TransientSelection, TransientSelectionType, OnshapeType, ParameterArrayType, QueryList, QueryListType, ValueWithUnits, ValueWithUnitsType } from '../../onshape-utils/featurescripttypes';
import { evaluateVisibilityCondition, getSpecFromFeatureSpec } from '../../onshape-utils/bttypetools';
import { arrayValueToFeaturescriptWithSpecs, getArrayMemberSpecs } from '../../onshape-utils/parameterarray';
import { valueTypeFromBTParameterSpec } from '../../onshape-utils/valuetypes';
import { escapeFsString } from '../../utils/stringutils';
import { UnitUtil } from '../../onshape-types-utils/unitutil';
import { OnshapeInputControl } from '../controls/onshapeinputcontrol';

export class OnshapeFeatureSpecInput extends OnshapeInput<any> {
    private featureSpec: BTFeatureSpec129;
    public paramInputs: { [parameterId: string]: OnshapeInput<any> } = {};
    public configuredParameters: { [parameterId: string]: OnshapeType } = {};
    public connectedParameters: { [parameterId: string]: boolean } = {};
    public hiddenParameters: { [parameterId: string]: boolean } = {};
    private updateCallback: () => void = () => { };

    constructor(socket: ClassicPreset.Socket, featureSpec: BTFeatureSpec129, label: string = 'Definition') {
        // Initialize as a map input without parameterSpec so it doesn't create default control
        super(socket, label, 'map');

        this.featureSpec = featureSpec;

        this.loadParameters();
        this.updateVisibilities();
    }

    private loadParameters(): void {
        const parameters = this.featureSpec.parameters;
        if (parameters == null) return;

        for (const param of parameters) {
            if (param.btType == null || param.parameterName == null || param.parameterId == null) {
                console.warn("Parameter is missing a btType or parameterName or parameterId", param);
                continue;
            }

            const paramId = param.parameterId;
            const spec = getSpecFromFeatureSpec(param);

            const socket = new OnshapeSocket(param.btType, valueTypeFromBTParameterSpec(param));
            const nestedSpecs = (spec as unknown as { parameters?: unknown }).parameters;
            const paramInput = spec.type === 'map' && Array.isArray(nestedSpecs)
                ? new OnshapeFeatureSpecInput(
                    socket,
                    { parameters: nestedSpecs } as unknown as BTFeatureSpec129,
                    param.parameterName,
                )
                : new OnshapeInput(
                    socket,
                    param.parameterName,
                    spec.type,
                    spec,
                );
            this.paramInputs[paramId] = paramInput;
            this.configuredParameters[paramId] = spec;

            if (spec.type === 'QueryList') {
                paramInput.showLabel = false;
            }
        }
    }

    public setUpdateCallback(callback: () => void): void {
        this.updateCallback = callback;
    }

    public updateParameter(parameterId: string, value: any): void {
        const configuredParam = this.configuredParameters[parameterId];
        if (configuredParam == null) {
            console.warn(`Could not find parameter ${parameterId}`);
            return;
        }
        this.configuredParameters[parameterId].value = value;

        // Find the child param input and update its control
        const paramInput = this.paramInputs[parameterId]
        if (paramInput) {
            (paramInput.control as any)?.setValue(value);
        }

        this.updateVisibilities();
    }

    /**
     * Updates visibilities of parameters in precedence:
     * 1. Connected parameters are always shown
     * 2. Parameters are shown based on visibility conditions
     * 3. Connected parameter dependencies are ignored in eval
     */
    public updateVisibilities(): void {
        let updateRequired = false;
        const parameters = this.featureSpec.parameters;

        if (parameters == null) { return; }

        for (const param of parameters) {
            if (param.btType == null || param.parameterName == null || param.parameterId == null) {
                console.warn("Parameter is missing a btType or parameterName or parameterId", param);
                continue;
            }

            const paramInput = this.paramInputs[param.parameterId]
            if (!paramInput) continue;

            const lastShowControl = paramInput.showControl;

            const connected = paramInput.isConnected();
            this.connectedParameters[param.parameterId] = connected;
            paramInput.showControl = true;

            // Connected parameters hide their control but stay visible
            if (connected) {
                this.hiddenParameters[param.parameterId] = false;
                paramInput.showControl = false;
                updateRequired = true;
                continue;
            }

            if (lastShowControl === false) {
                updateRequired = true;
            }

            // Update visibility from visibility condition
            const updatedVisibility = this.updateParameterVisibility(param) !== false;
            const lastVisibility = this.hiddenParameters[param.parameterId] !== true;
            if (updatedVisibility != null && lastVisibility !== updatedVisibility) {
                this.hiddenParameters[param.parameterId] = !updatedVisibility;
                updateRequired = true;
            }
        }

        if (updateRequired) {
            this.updateCallback();
        }
    }

    private updateParameterVisibility(parameter: BTParameterSpec6): boolean | null {
        const visibilityCondition = parameter.visibilityCondition;
        if (visibilityCondition == null) {
            return null;
        }
        return evaluateVisibilityCondition(visibilityCondition, this.configuredParameters, this.connectedParameters);
    }

    private getSpecFeaturescript(spec: OnshapeType<any>, memberSpecs: BTParameterSpec6[] = []): string {
        if (spec.type === "ValueWithUnits") {
            const value = spec.value as ValueWithUnits;
            const units = UnitUtil.normalize(value.units);
            // Unitless quantities (e.g. helix revolutions) have an
            // empty unit: emit the bare number, never `4 * `
            // (invalid FS, live-proven 2026-12-14 on helix insert).
            return units ? `${value.value} * ${units}` : `${value.value}`;
        } else if (spec.type === "Enum") {
            const enumSpec = spec as EnumType;
            if (enumSpec.enumName == null || enumSpec.enumName === '') {
                throw new Error(
                    `Cannot generate FeatureScript: Enum parameter "${(spec as unknown as { parameterId?: string }).parameterId ?? '?'}" has no enum type name; ` +
                    `it cannot be emitted as a definition-map value.`,
                );
            }
            // Wave 4a (nodelib P2-1): an unset enum value must never emit
            // the trailing-dot form `EnumType.` — fall back to the spec's
            // first option (the mode the UI stores by default).
            const member = enumSpec.value == null || enumSpec.value === "" ? enumSpec.options?.[0] : enumSpec.value;
            if (member == null || member === "") {
                throw new Error(
                    `Cannot generate FeatureScript: Enum parameter "${(spec as unknown as { parameterId?: string }).parameterId ?? '?'}" has no value and the spec lists no options; ` +
                    `wire it or set its literal on the node.`,
                );
            }
            return `${enumSpec.enumName}.${member}`;
        } else if (spec.type === "String") {
            return `"${escapeFsString(String(spec.value ?? ""))}"`;
        } else if (spec.type === "Boolean") {
            return spec.value;
        } else if (spec.type === "LookupTable") {
            const table = (spec.value ?? {}) as Record<string, unknown>;
            const entries = Object.entries(table)
                .filter(([, v]) => v != null)
                .map(([k, v]) => `"${escapeFsString(k)}": ${typeof v === "string" ? `"${escapeFsString(v)}"` : String(v)}`);
            return `lookupTablePath({${entries.join(", ")}})`;
        } else if (spec.type === "ParameterArray") {
            return arrayValueToFeaturescriptWithSpecs(spec as ParameterArrayType, memberSpecs);
        } else if (spec.type === "QueryList") {
            const selections = Array.isArray(spec.value) ? (spec.value as TransientSelectionType["value"]) : [];
            if (!Array.isArray(selections) || selections.length === 0) return `qUnion([])`;
            return `qUnion([${selections.map((selection) => `makeRobustQuery(context, qTransient("${escapeFsString(String(selection.selectionId))}"))`).join(', ')}])`;
        }
        throw new Error(
            `Cannot generate FeatureScript: unsupported parameter type "${spec.type}" for parameter "${(spec as unknown as { parameterId?: string }).parameterId ?? '?'}" ` +
            `(supported: ValueWithUnits, Enum, Boolean, String, ParameterArray, QueryList, LookupTable).`,
        );
    }

    public getTopLevelVariables(): { [symbol: string]: string } {
        const tLVs: { [symbol: string]: string } = {};
        for (const paramId in this.paramInputs) {
            const paramInput = this.paramInputs[paramId];
            if (!paramInput) { continue; };
            const control = (paramInput as any).control as OnshapeInputControl<any>;
            if (control == null) {
                continue;
            }
            const type = control.type;
            if (type === "QueryList") {
                const selections = (control as OnshapeInputControl<TransientSelectionType>).getCurrentValue();
                if (selections.length === 0) {
                    continue;
                }
                const featurescript = `qUnion([${selections.map((selection) => {
                    return `makeRobustQuery(context, qTransient("${escapeFsString(String(selection.selectionId))}"))`;
                }).join(', ')}])`;
                tLVs[paramId] = featurescript;
            }

        }
        return tLVs;
    }

    public getFeaturescript(variableMapping: Record<string, string>): string {
        const parameterValues: { [key: string]: string } = {};

        const computeValue = (paramId: string, paramInput: OnshapeInput<any>): string | undefined => {
            const referencedValue = variableMapping[paramId];
            if (referencedValue != null) {
                return referencedValue;
            }
            // this is not ideal, but need to get the spec to get correct featurescript
            const control = (paramInput as any).control as OnshapeInputControl<any>;
            if (control == null) {
                return undefined;
            }
            const value = control.getCurrentValue?.();
            const parameterInfo = Object.assign({}, control.getSpec()) as OnshapeType<any>;
            parameterInfo.value = value;
            const memberSpecs = getArrayMemberSpecs(
                (this.featureSpec.parameters ?? []).find(
                    (p) => p.parameterId === paramId
                ) as BTParameterSpec6
            );
            if (value == null) {
                throw new Error(
                    `Cannot generate FeatureScript: parameter "${paramId}" is not connected and has no value. ` +
                    `Wire it or set a literal value on the node.`,
                );
            }
            return this.getSpecFeaturescript(parameterInfo, memberSpecs);
        };

        for (const paramId in this.paramInputs) {
            // Emit EVERY spec parameter, including visibility-hidden
            // ones: a BTMFeature always carries its full parameter
            // set, and std's feature builders (extrude first) read
            // keys such as booleanScope/defaultScope and the surface
            // operation family unconditionally — omitting hidden keys
            // fails evaluation (live-proven 2026-12-14: sketch extrudes
            // inserted "successfully" per the synchronous response but
            // regenerated in ERROR with Parts(0); UI-created extrude
            // carries all 55 parameters). Visibility governs the
            // editor UI only, never emission.

            const paramInput = this.paramInputs[paramId];
            if (!paramInput) { continue; };

            // Hidden parameters with no stored value (e.g. a pattern's
            // instanceFunction when patterning bodies) are omitted —
            // the UI feature carries them valueless in that mode too.
            // Visible unwired parameters still throw in computeValue.
            if (this.hiddenParameters[paramId] === true && variableMapping[paramId] == null) {
                const ctrl = (paramInput as any).control as OnshapeInputControl<any> | undefined;
                const current = ctrl?.getCurrentValue?.();
                if (current == null) {
                    continue;
                }
                // Hidden quantities carry spec-authored example defaults
                // (0.025 m offsets, 3 deg draft) where a UI-created
                // feature carries inert zeros; std builders validate
                // the inactive values too. Emit zero in the stored unit.
                const specInfo = ctrl?.getSpec?.();
                // Zero only spec-default values (factory junk). An
                // explicit user value (panel edit / updateParameter)
                // differs from the spec default and must be preserved
                // even when the parameter is hidden-by-default (helix
                // carries ALL parameters hidden from the factory;
                // zeroing its height/startRadius broke evaluation).
                const curQ = current as { value?: unknown; units?: unknown } | null;
                const specDefault = (
                    (this.featureSpec.parameters ?? []).find(
                        (p) => p.parameterId === paramId
                    ) as BTParameterSpec6 | undefined
                )?.defaultValue as { value?: unknown; units?: unknown } | undefined;
                const isSpecDefault =
                    curQ != null &&
                    specDefault != null &&
                    typeof curQ.value === 'number' &&
                    typeof specDefault.value === 'number' &&
                    curQ.value === specDefault.value &&
                    UnitUtil.normalize(String(curQ.units ?? '')) ===
                        UnitUtil.normalize(String(specDefault.units ?? ''));
                if (
                    isSpecDefault &&
                    specInfo?.type === 'ValueWithUnits' &&
                    current != null && typeof current === 'object' && typeof (current as { value?: unknown }).value === 'number'
                ) {
                    const zeroed = {
                        ...specInfo,
                        value: { value: 0, units: (current as { units?: unknown }).units },
                    } as OnshapeType<any>;
                    const memberSpecs = getArrayMemberSpecs(
                        (this.featureSpec.parameters ?? []).find(
                            (p) => p.parameterId === paramId
                        ) as BTParameterSpec6
                    );
                    parameterValues[paramId] = this.getSpecFeaturescript(zeroed, memberSpecs);
                    continue;
                }
                // Wave 2 (nodelib P0-3, String slice): a hidden String
                // carrying only its spec example default emits inert ""
                // instead of the example text. Enum/Boolean spec defaults
                // are valid first-mode values and stay as-is; hidden Query
                // example inerting beyond the booleanScope family remains
                // Wave 4 (needs oracle-driven member selection).
                if (
                    specInfo?.type === 'String' &&
                    typeof current === 'string' &&
                    current !== "" &&
                    specDefault != null &&
                    (specDefault as { value?: unknown }).value === current
                ) {
                    parameterValues[paramId] = '""';
                    continue;
                }
            }

            const computed = computeValue(paramId, paramInput);
            if (computed != null) {
                parameterValues[paramId] = computed;
            }
        }

        // booleanScope/defaultScope are core boolean-prep keys: std's
        // extrude/boolean builders require them in the definition map
        // even when the spec visibility condition hides them (NEW-body
        // operations). Omitting them fails evaluation with
        // featureState ERROR (live-proven on sketch extrudes,
        // 2026-12-14: sketch-only graph inserts clean, adding the
        // extrude fails). Always emit stored values when present.
        for (const requiredId of ["booleanScope", "defaultScope"]) {
            if (parameterValues[requiredId] === undefined) {
                const requiredInput = this.paramInputs[requiredId];
                if (requiredInput) {
                    const computed = computeValue(requiredId, requiredInput);
                    if (computed != null) {
                        parameterValues[requiredId] = computed;
                    }
                }
            }
        }

        // Boolean prep (std subfeatureToolsTargets): defaultScope=false
        // makes booleanScope the merge target verbatim; an empty
        // qUnion([]) scope then targets nothing and the boolean fails
        // (BOOLEAN_NEED_ONE_SOLID). A UI feature defaults boolean
        // operations to "merge with all" (defaultScope=true) with an
        // empty stored scope. Mirror that: empty emitted scope =>
        // defaultScope=true. NEW operations ignore scope entirely.
        if (parameterValues["operationType"] !== "NewBodyOperationType.NEW") {
            if (parameterValues["booleanScope"] === "qUnion([])") {
                parameterValues["defaultScope"] = "true";
            }
            if (parameterValues["booleanSurfaceScope"] === "qUnion([])") {
                parameterValues["defaultSurfaceScope"] = "true";
            }
        }

        return [
            `{`,
            Object.entries(parameterValues)
                .map(([key, value]) => {
                    return `"${escapeFsString(key)}": ${value}`;
                })
                .join(',\n\t'),
            '}'
        ].join('\n');
    }
}
