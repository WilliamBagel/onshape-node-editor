import type { CatalogPort } from "../onshape/catalog/types";

/**
 * Enum literal options for catalog ports (#102).
 *
 * FunctionNode inputs typed `Enum` carry no definition map to source their
 * legal values from, so the members are curated here keyed by the scraped
 * enum type name (`CatalogPort.scrapedType`, e.g. `EntityType`). Options are
 * full FeatureScript literals (`EntityType.EDGE`) — the same form ports use
 * for `defaultLiteral` and the `literals` serialization — so a control
 * choice feeds codegen and save/load unchanged.
 *
 * Unknown enum types fall back to the port's `defaultLiteral` as the only
 * option, preserving the pre-control behaviour exactly.
 */
export const ENUM_LITERAL_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  EntityType: ["BODY", "FACE", "EDGE", "VERTEX"],
};

/** The enum type name a port's literal belongs to, when known. */
export function enumTypeNameForPort(
  port: Pick<CatalogPort, "scrapedType" | "enumName">,
): string | undefined {
  if (port.enumName != null && port.enumName !== "") {
    return port.enumName;
  }
  const scraped = port.scrapedType?.trim();
  // The generic `Enum` discriminator names no concrete enum type.
  if (scraped != null && scraped !== "" && scraped !== "Enum") {
    return scraped;
  }
  return undefined;
}

/**
 * Normalize a literal for `port` to its qualified form: a bare member
 * (`EDGE`) gains its enum prefix (`EntityType.EDGE`); anything already
 * qualified or not a plain identifier is returned verbatim.
 */
export function normalizeEnumLiteral(
  port: Pick<CatalogPort, "scrapedType" | "enumName">,
  value: string | undefined,
): string | undefined {
  if (value == null || value === "") {
    return undefined;
  }
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    const enumName = enumTypeNameForPort(port);
    return enumName != null ? `${enumName}.${value}` : value;
  }
  return value;
}

/**
 * Full-literal options for an Enum port's dropdown: the curated members of
 * its enum type, or just the port's (normalized) `defaultLiteral` when the
 * enum type is not in the registry. A defaultLiteral outside the curated
 * members is prepended so the initial value is always selectable.
 */
export function enumLiteralOptions(
  port: Pick<CatalogPort, "scrapedType" | "enumName" | "defaultLiteral">,
): string[] {
  const enumName = enumTypeNameForPort(port);
  const members = enumName != null ? ENUM_LITERAL_MEMBERS[enumName] : undefined;
  const fallback = normalizeEnumLiteral(port, port.defaultLiteral);
  if (members == null || members.length === 0) {
    return fallback != null ? [fallback] : [];
  }
  const options = members.map((member) => `${enumName}.${member}`);
  if (fallback != null && !options.includes(fallback)) {
    options.unshift(fallback);
  }
  return options;
}
