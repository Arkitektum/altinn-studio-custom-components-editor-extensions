import type { JsonNode, JsonObject, JsonString } from "./jsonTree.ts";
import { findLocationAt } from "./jsonTree.ts";

/**
 * The components package's `resourceBindingDefaults.json`: for each tag name, every `resourceBindings` key the
 * component reads, as a dotted path (`adresse.title` is `{ "adresse": { "title": … } }`), with the id it shows when the
 * layout does not set the key, or null when it has none.
 */
export type BindingDefaults = Record<string, Record<string, string | null>>;

/** A property name inside a custom component's `resourceBindings`. */
export interface BindingKey {
    node: JsonString;
    tagName: string;
    /** The dotted path from `resourceBindings` down to the key, the way the defaults file names it. */
    path: string;
    /** The key's value, when it has one. */
    value?: JsonNode;
}

/** What the package says about a key: one key with its default, a group of keys, or a key the component does not read. */
export type BindingKeyInfo =
    { kind: "key"; defaultId: string | null } | { kind: "group"; keys: { key: string; defaultId: string | null }[] } | { kind: "unread" };

/** The `resourceBindings` key at the offset, or undefined when the offset is not on one in a component with a tag name. */
export function findBindingKeyAt(root: JsonNode | undefined, offset: number): BindingKey | undefined {
    const location = findLocationAt(root, offset);
    if (!location?.isKey) {
        return undefined;
    }
    const { ancestors, path } = location;
    // The nearest `resourceBindings` above the key, with only property names between them: a number is a step into an
    // array, and no key under one is a binding.
    for (let index = path.length - 2; index >= 0; index--) {
        if (path[index] !== "resourceBindings") {
            continue;
        }
        const steps = path.slice(index + 1);
        if (!steps.every((step) => typeof step === "string")) {
            return undefined;
        }
        const tagName = stringProperty(ancestors[index], "tagName");
        if (!tagName) {
            return undefined;
        }
        const node = location.node as JsonString;
        const holder = ancestors[ancestors.length - 1] as JsonObject;
        const value = holder.properties.find((property) => property.key === node)?.value;
        return { node, tagName, path: steps.join("."), ...(value ? { value } : {}) };
    }
    return undefined;
}

/** What the defaults say about a key, or undefined when they do not know the component. */
export function bindingKeyInfo(defaults: BindingDefaults | undefined, key: BindingKey): BindingKeyInfo | undefined {
    const component = defaults?.[key.tagName];
    if (!component) {
        return undefined;
    }
    if (Object.hasOwn(component, key.path)) {
        return { kind: "key", defaultId: component[key.path] ?? null };
    }
    const prefix = `${key.path}.`;
    const keys = Object.entries(component)
        .filter(([path]) => path.startsWith(prefix))
        .map(([path, defaultId]) => ({ key: path.slice(prefix.length), defaultId }));
    return keys.length > 0 ? { kind: "group", keys } : { kind: "unread" };
}

/** The defaults file's contents, or undefined when it is not an object of objects. */
export function parseBindingDefaults(text: string): BindingDefaults | undefined {
    try {
        const parsed = JSON.parse(text) as unknown;
        const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
        return isObject(parsed) && Object.values(parsed).every(isObject) ? (parsed as BindingDefaults) : undefined;
    } catch {
        return undefined;
    }
}

function stringProperty(container: JsonNode | undefined, name: string): string | undefined {
    if (container?.type !== "object") {
        return undefined;
    }
    const value = container.properties.find((property) => property.key.value === name)?.value;
    return value?.type === "string" ? value.value : undefined;
}
