import type { JsonNode, JsonString } from "./jsonTree.ts";
import type { BindingDefaults } from "./bindingKeys.ts";
import { findLocationAt } from "./jsonTree.ts";

/**
 * The hover on a custom component's `tagName` in a layout: what the components package publishes about it, the
 * `dataModelBindings` keys it reads (`dataModelBindingKeys.json`) and the `resourceBindings` keys it reads with their
 * default ids (`resourceBindingDefaults.json`), and a link to its example in the documentation.
 *
 * Nothing here reads files. The caller hands over the package's files, parsed.
 */

/** The package's `dataModelBindingKeys.json` entry for one component. */
export interface ComponentBindingKeys {
    expected: string[];
    oneOf?: string[][];
    optional?: string[];
    /** Keys the component no longer reads, each with a hint saying what replaced it. */
    deprecated: Record<string, string>;
}

/** The package's `dataModelBindingKeys.json`, by tag name. */
export type DataModelBindingKeys = Record<string, ComponentBindingKeys>;

/** The documentation site, where each component's example has the anchor `component-<tagName>`. */
export const DOCUMENTATION_URL = "https://arkitektum.github.io/altinn-studio-custom-components-docs/";

/** The link to a component's example in the documentation. */
export function documentationUrl(tagName: string): string {
    return `${DOCUMENTATION_URL}#component-${encodeURIComponent(tagName)}`;
}

/** The file's contents, or undefined when it is not JSON of that shape. A component entry of another shape is left out. */
export function parseDataModelBindingKeys(text: string): DataModelBindingKeys | undefined {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return undefined;
    }
    if (!isObject(parsed)) {
        return undefined;
    }
    const result: DataModelBindingKeys = {};
    for (const [tagName, entry] of Object.entries(parsed)) {
        if (!isObject(entry) || !isStrings(entry.expected) || !isObject(entry.deprecated)) {
            continue;
        }
        const deprecated = Object.fromEntries(
            Object.entries(entry.deprecated).filter((pair): pair is [string, string] => typeof pair[1] === "string")
        );
        result[tagName] = {
            expected: entry.expected,
            deprecated,
            ...(Array.isArray(entry.oneOf) && entry.oneOf.every(isStrings) ? { oneOf: entry.oneOf } : {}),
            ...(isStrings(entry.optional) ? { optional: entry.optional } : {})
        };
    }
    return result;
}

/** The value of a component's `tagName` at the offset, or undefined anywhere else. */
export function findTagNameAt(root: JsonNode | undefined, offset: number): JsonString | undefined {
    const location = findLocationAt(root, offset);
    const { path } = location ?? { path: [] };
    // A component in a layout: `data.layout[<n>].tagName`.
    return location &&
        !location.isKey &&
        location.node.type === "string" &&
        path.length === 4 &&
        path[0] === "data" &&
        path[1] === "layout" &&
        typeof path[2] === "number" &&
        path[3] === "tagName"
        ? location.node
        : undefined;
}

/** What the hover says about a component, or undefined when the package knows nothing of it. */
export interface ComponentHover {
    tagName: string;
    /** Lines about its `dataModelBindings`, or undefined when the package's file does not have it. */
    bindings?: string[];
    /** Each `resourceBindings` key it reads with its default id, or undefined when the package's file does not have it. */
    resourceKeys?: { key: string; defaultId: string | null }[];
    documentationUrl: string;
}

export function componentHover(
    tagName: string,
    bindingKeys: DataModelBindingKeys | undefined,
    defaults: BindingDefaults | undefined
): ComponentHover | undefined {
    const keys = bindingKeys?.[tagName];
    const resourceDefaults = defaults?.[tagName];
    if (!keys && !resourceDefaults) {
        return undefined;
    }
    return {
        tagName,
        ...(keys ? { bindings: bindingLines(keys) } : {}),
        ...(resourceDefaults ? { resourceKeys: Object.entries(resourceDefaults).map(([key, defaultId]) => ({ key, defaultId })) } : {}),
        documentationUrl: documentationUrl(tagName)
    };
}

/** One line per kind of key: required, one of a group, optional, and each key no longer read with its hint. */
function bindingLines(keys: ComponentBindingKeys): string[] {
    const deprecated = Object.entries(keys.deprecated);
    const lines = [
        ...(keys.expected.length > 0 ? [`Required: ${keys.expected.join(", ")}`] : []),
        ...(keys.oneOf ?? []).map((group) => `Exactly one of: ${group.join(" or ")} (when more are bound, the first of them in this order is read)`),
        ...(keys.optional && keys.optional.length > 0 ? [`Optional: ${keys.optional.join(", ")}`] : []),
        ...deprecated.map(([key, hint]) => `No longer read: ${key}. ${hint}.`)
    ];
    return lines.length > 0 ? lines : ["Reads no data model binding."];
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStrings(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}
