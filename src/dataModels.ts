import type { JsonLocation, JsonNode, JsonObject, JsonString } from "./jsonTree.ts";
import { findLocationAt, visitStrings } from "./jsonTree.ts";

/**
 * The data model side of a layout: which string is a `dataModelBindings` path or data type, and which paths the app's
 * data model has. The model is the JSON schema Altinn Studio writes beside the XSD, `App/models/<dataType>.schema.json`.
 *
 * Nothing here reads files. The caller hands over the texts, as for the text resources.
 */

/** One path a binding can name, and what kind of value it leads to. */
export interface ModelPath {
    /** Property names joined with dots, as a binding writes it: `eiendomByggested.adresse.postnr`. */
    path: string;
    /** `string`, `number`, `boolean`, `object`, `list of object` and the like. */
    type: string;
}

/** A string in `dataModelBindings`: a path (`field`), or the data type of an object binding (`dataType`). */
export interface DataBinding {
    node: JsonString;
    kind: "field" | "dataType";
    /** The data type an object binding names, when it names one. Undefined for the layout set's own. */
    dataType?: string;
}

type Schema = Record<string, unknown>;

/** How deep paths are followed. Studio's models from the XSDs reach about eight levels. */
const MAX_DEPTH = 12;
/** A cap on the number of paths, so a model that refers to itself in many ways cannot stall the editor. */
const MAX_PATHS = 20000;

/**
 * Every path in a data model, depth first in the model's own order, sections included since a binding may name a whole
 * object. A list is followed into its items: app-frontend adds the index itself, so a binding inside a repeating group
 * writes the path without one. A type met again further down its own path is listed but not followed.
 */
export function modelPaths(schema: unknown): ModelPath[] {
    if (!isSchema(schema)) {
        return [];
    }
    const paths: ModelPath[] = [];
    const visit = (node: Schema, prefix: string, seen: ReadonlySet<string>, depth: number): void => {
        for (const [name, child] of collectProperties(schema, node, seen)) {
            if (paths.length >= MAX_PATHS) {
                return;
            }
            const path = prefix ? `${prefix}.${name}` : name;
            const { node: resolved, refs, cycle } = resolve(schema, child, seen);
            if (cycle) {
                // Its type is described from scratch, but the path stops here.
                const fresh = resolve(schema, child, new Set());
                paths.push({ path, type: describe(schema, fresh.node, fresh.refs) });
                continue;
            }
            paths.push({ path, type: describe(schema, resolved, refs) });
            const inner = itemsOf(schema, resolved, refs);
            if (depth < MAX_DEPTH && inner) {
                visit(inner.node, path, inner.refs, depth + 1);
            }
        }
    };
    visit(schema, "", new Set(), 1);
    return paths;
}

/** The `dataModelBindings` string at the offset, or undefined when the offset is not in one. */
export function findDataBindingAt(root: JsonNode | undefined, offset: number): DataBinding | undefined {
    const location = findLocationAt(root, offset);
    return location ? dataBindingOf(location) : undefined;
}

/** Every `dataModelBindings` string in the layout, in document order. */
export function findDataBindings(root: JsonNode | undefined): DataBinding[] {
    const bindings: DataBinding[] = [];
    visitStrings(root, (location) => {
        const binding = dataBindingOf(location);
        if (binding) {
            bindings.push(binding);
        }
    });
    return bindings;
}

/**
 * Whether a binding's path is certainly not in the model. The list of paths can stop short, at a type that contains
 * itself, at the depth limit or at the cap on paths, so a path is only unknown where the list says so: its first step is
 * not a property at the top, the nearest path above it that the model has was followed and has no such property, or it
 * goes on from a plain value. An index (`eiendom[0]`) is left out, as the paths have none. An empty path is not judged.
 */
export function isUnknownPath(binding: string, paths: ModelPath[]): boolean {
    const path = binding.replace(/\[[^\]]*\]/g, "");
    if (path === "" || paths.length >= MAX_PATHS) {
        return false;
    }
    const types: Map<string, string> = new Map(paths.map((entry) => [entry.path, entry.type]));
    if (types.has(path)) {
        return false;
    }
    const steps = path.split(".");
    for (let length = steps.length - 1; length > 0; length--) {
        const parent = steps.slice(0, length).join(".");
        const type = types.get(parent);
        if (type === undefined) {
            continue;
        }
        const followed = paths.some((entry) => entry.path.startsWith(`${parent}.`));
        return followed || PLAIN_TYPES.has(type);
    }
    return true;
}

/** The types of a value a path cannot go on from. */
const PLAIN_TYPES = new Set(["string", "number", "integer", "boolean"]);

/** The binding the string at the location is, or undefined when it is not one. */
function dataBindingOf(location: JsonLocation): DataBinding | undefined {
    if (location.isKey || location.node.type !== "string") {
        return undefined;
    }
    const { ancestors, path } = location;
    const index = path.lastIndexOf("dataModelBindings");
    if (index === -1) {
        return undefined;
    }
    const steps = path.slice(index + 1);
    const node = location.node;
    // `"key": "path"`
    if (steps.length === 1 && typeof steps[0] === "string") {
        return { node, kind: "field" };
    }
    // `"key": { "dataType": "…", "field": "path" }`
    if (steps.length === 2 && typeof steps[0] === "string" && (steps[1] === "field" || steps[1] === "dataType")) {
        if (steps[1] === "dataType") {
            return { node, kind: "dataType" };
        }
        const dataType = stringProperty(ancestors[index + 2], "dataType");
        return { node, kind: "field", ...(dataType ? { dataType } : {}) };
    }
    return undefined;
}

/**
 * The data type a layout's bindings use: for `App/ui/<set>/layouts/<page>.json` the `dataType` of the set in
 * `App/ui/layout-sets.json`, and for an app without layout sets the first data type in `applicationmetadata.json` with a
 * model class. `layoutSetsText` and `metadataText` are those files' texts, or undefined when they are missing.
 */
export function layoutDataType(
    layoutSet: string | undefined,
    layoutSetsText: string | undefined,
    metadataText: string | undefined
): string | undefined {
    if (layoutSet !== undefined) {
        const sets = parse(layoutSetsText)?.sets;
        const set = Array.isArray(sets) ? sets.find((candidate) => isSchema(candidate) && candidate.id === layoutSet) : undefined;
        return isSchema(set) && typeof set.dataType === "string" ? set.dataType : undefined;
    }
    const dataTypes = parse(metadataText)?.dataTypes;
    const withModel = Array.isArray(dataTypes)
        ? dataTypes.find((candidate) => isSchema(candidate) && isSchema(candidate.appLogic) && typeof candidate.appLogic.classRef === "string")
        : undefined;
    return isSchema(withModel) && typeof withModel.id === "string" ? withModel.id : undefined;
}

/** The properties of a schema node, from `properties` and from every branch of `allOf`, `anyOf` and `oneOf`. */
function collectProperties(root: Schema, node: Schema, seen: ReadonlySet<string>): Map<string, unknown> {
    const properties: Map<string, unknown> = new Map();
    // Branches end: a loop through $ref is cut when a reference comes round again, and resolves to an empty schema.
    const gather = (candidate: unknown, refs: ReadonlySet<string>): void => {
        const { node: resolved, refs: inner } = resolve(root, candidate, refs);
        if (isSchema(resolved.properties)) {
            for (const [name, child] of Object.entries(resolved.properties)) {
                if (!properties.has(name)) {
                    properties.set(name, child);
                }
            }
        }
        for (const keyword of ["allOf", "anyOf", "oneOf"]) {
            const branches = resolved[keyword];
            if (Array.isArray(branches)) {
                branches.forEach((branch) => gather(branch, inner));
            }
        }
    };
    gather(node, seen);
    return properties;
}

/** Follows `$ref`s to the schema they name, remembering each, and says whether one was already on the path. */
function resolve(root: Schema, node: unknown, seen: ReadonlySet<string>): { node: Schema; refs: ReadonlySet<string>; cycle: boolean } {
    let current: unknown = node;
    const refs = new Set(seen);
    for (let hops = 0; isSchema(current) && typeof current.$ref === "string" && hops < 32; hops++) {
        const ref = current.$ref;
        if (refs.has(ref)) {
            return { node: {}, refs, cycle: true };
        }
        refs.add(ref);
        current = pointer(root, ref);
    }
    return { node: isSchema(current) ? current : {}, refs, cycle: false };
}

/** Where a path goes on from a value: into an object itself, or into the items of a list. Undefined for a plain value. */
function itemsOf(root: Schema, node: Schema, refs: ReadonlySet<string>): { node: Schema; refs: ReadonlySet<string>; cycle: boolean } | undefined {
    if (types(node).includes("array")) {
        return node.items === undefined ? undefined : resolve(root, node.items, refs);
    }
    return collectProperties(root, node, refs).size > 0 ? { node, refs, cycle: false } : undefined;
}

function describe(root: Schema, node: Schema, refs: ReadonlySet<string>): string {
    if (types(node).includes("array")) {
        const items = node.items === undefined ? undefined : resolve(root, node.items, refs);
        return items && !items.cycle ? `list of ${describe(root, items.node, items.refs)}` : "list";
    }
    if (collectProperties(root, node, refs).size > 0) {
        return "object";
    }
    const [type] = types(node).filter((candidate) => candidate !== "null");
    if (type) {
        return type;
    }
    // A nullable value written as `anyOf: [{ $ref }, { type: "null" }]`.
    for (const keyword of ["anyOf", "oneOf", "allOf"]) {
        const branches = node[keyword];
        if (Array.isArray(branches)) {
            for (const branch of branches) {
                const resolved = resolve(root, branch, refs);
                const described = resolved.cycle ? "" : describe(root, resolved.node, resolved.refs);
                if (described && described !== "null" && described !== "value") {
                    return described;
                }
            }
        }
    }
    return "value";
}

function types(node: Schema): string[] {
    const { type } = node;
    return typeof type === "string" ? [type] : Array.isArray(type) ? type.filter((entry): entry is string => typeof entry === "string") : [];
}

/** The schema at a local JSON pointer such as `#/$defs/Adresse`, or undefined for any other reference. */
function pointer(root: Schema, ref: string): unknown {
    if (!ref.startsWith("#")) {
        return undefined;
    }
    let current: unknown = root;
    for (const segment of ref.slice(1).split("/").filter(Boolean)) {
        const key = decodeURIComponent(segment).replace(/~1/g, "/").replace(/~0/g, "~");
        current = isSchema(current) ? current[key] : undefined;
    }
    return current;
}

function parse(text: string | undefined): Schema | undefined {
    if (text === undefined) {
        return undefined;
    }
    try {
        const parsed = JSON.parse(text) as unknown;
        return isSchema(parsed) ? parsed : undefined;
    } catch {
        return undefined;
    }
}

/** Parses a model file's text, or undefined when it is not a JSON object. */
export function parseModel(text: string | undefined): Schema | undefined {
    return parse(text);
}

function isSchema(value: unknown): value is Schema {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringProperty(container: JsonObject | JsonNode | undefined, name: string): string | undefined {
    if (container?.type !== "object") {
        return undefined;
    }
    const value = container.properties.find((property) => property.key.value === name)?.value;
    return value?.type === "string" ? value.value : undefined;
}
