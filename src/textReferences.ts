import type { JsonLocation, JsonNode, JsonString } from "./jsonTree.ts";
import { findLocationAt, visitStrings } from "./jsonTree.ts";

/**
 * Where in a layout a text id can be written:
 * - `resourceBindings`: any string inside a custom component's `resourceBindings`, at any depth, since composite
 *   components take groups of bindings. These are read by the components package, which knows only the app's texts and
 *   its own.
 * - `textResourceBindings`: a string value of a component's `textResourceBindings`, or a result of an `if` expression
 *   there. app-frontend reads these, so a value may also be literal text or one of app-frontend's own keys.
 * - `textExpression`: the id in a `["text", id]` expression, wherever in the layout it is.
 */
export type TextReferenceKind = "resourceBindings" | "textResourceBindings" | "textExpression";

export interface TextReference {
    kind: TextReferenceKind;
    node: JsonString;
}

/**
 * The shape app-frontend treats as a text id rather than literal text: dot separated words, at least two of them. The
 * same rule the components package's resource usage checks use.
 */
export const TEXT_ID_PATTERN = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/;

/** The kind of text reference a string value is, or undefined when it is not one. */
export function classifyLocation(location: JsonLocation): TextReferenceKind | undefined {
    if (location.isKey || location.node.type !== "string") {
        return undefined;
    }
    const parent = location.ancestors[location.ancestors.length - 1];
    if (parent?.type === "array" && location.path[location.path.length - 1] === 1 && isTextExpression(parent.items)) {
        return "textExpression";
    }
    // The nearest binding object decides. Its own value is at index + 1, and the string has to sit at least one step below
    // that, under a binding name.
    for (let index = location.path.length - 2; index >= 0; index--) {
        const segment = location.path[index];
        if (segment === "resourceBindings" || segment === "textResourceBindings") {
            const below = location.ancestors.slice(index + 1);
            const steps = location.path.slice(index + 1);
            return segment === "resourceBindings"
                ? isBindingGroupPath(below)
                    ? segment
                    : undefined
                : isTextBindingPath(below, steps)
                  ? segment
                  : undefined;
        }
    }
    return undefined;
}

/** A resourceBindings value is an id, or a group of ids under names, nested as deep as the component wants. */
function isBindingGroupPath(containers: JsonLocation["ancestors"]): boolean {
    return containers.every((container) => container.type === "object");
}

/**
 * A textResourceBindings value is an id, or an `if` expression whose results are ids: `["if", condition, then]` or
 * `["if", condition, then, "else", otherwise]`, nested in either result. Strings in the condition are data model paths
 * and literals, not ids.
 */
function isTextBindingPath(containers: JsonLocation["ancestors"], steps: JsonLocation["path"]): boolean {
    const [bindings, ...expressions] = containers;
    if (bindings?.type !== "object") {
        return false;
    }
    return expressions.every((container, index) => {
        const step = steps[index + 1];
        const [name] = container.type === "array" ? container.items : [];
        return name?.type === "string" && name.value === "if" && (step === 2 || step === 4);
    });
}

/** The text reference at the offset, or undefined when the offset is not inside one. */
export function findReferenceAt(root: JsonNode | undefined, offset: number): TextReference | undefined {
    const location = findLocationAt(root, offset);
    const kind = location ? classifyLocation(location) : undefined;
    return location && kind ? { kind, node: location.node as JsonString } : undefined;
}

/** Every text reference in the document, in document order. */
export function findReferences(root: JsonNode | undefined): TextReference[] {
    const references: TextReference[] = [];
    visitStrings(root, (location) => {
        const kind = classifyLocation(location);
        if (kind) {
            references.push({ kind, node: location.node as JsonString });
        }
    });
    return references;
}

/** The texts of an option that Altinn's own components look up as text ids. */
const OPTION_TEXT_KEYS: readonly string[] = ["label", "description", "helpText"];

/**
 * Where Altinn's own components have texts outside `textResourceBindings` that are looked up as text ids, as the path
 * below the component. `[]` is any item of a list and `*` any property. From Altinn's `layout.schema.v1.json`.
 */
const COMPONENT_TEXT_PATHS: readonly (readonly string[])[] = [
    // Options written in the layout, and options made from a repeating group
    ...OPTION_TEXT_KEYS.flatMap((key) => [
        ["options", "[]", key],
        ["source", key]
    ]),
    // Subform
    ["tableColumns", "[]", "headerContent"],
    // Tabs
    ["tabs", "[]", "title"],
    // Cards
    ["cards", "[]", "title"],
    ["cards", "[]", "description"],
    ["cards", "[]", "footer"],
    // SimpleTable
    ["columns", "[]", "header"],
    // List
    ["tableHeaders", "*"],
    // Grid, and the rows around a RepeatingGroup
    ...["rows", "rowsBefore", "rowsAfter"].flatMap((rows) => [
        [rows, "[]", "cells", "[]", "text"],
        [rows, "[]", "cells", "[]", "help"]
    ])
];

/** Whether a string is a text in one of the {@link COMPONENT_TEXT_PATHS} of a component in a layout. */
function isComponentText({ path }: JsonLocation): boolean {
    const [data, layout, component, ...below] = path;
    return (
        data === "data" &&
        layout === "layout" &&
        typeof component === "number" &&
        COMPONENT_TEXT_PATHS.some((textPath) => textPath.length === below.length && textPath.every((step, index) => isStep(step, below[index])))
    );
}

function isStep(step: string, segment: string | number | undefined): boolean {
    return step === "[]" ? typeof segment === "number" : step === "*" ? typeof segment === "string" : step === segment;
}

/**
 * Every string in a layout that can name a text id, in document order: the text references, and the texts Altinn's own
 * components have elsewhere, such as an option's label or a tab's title. Those are often literal, so they are no
 * {@link TextReference}, which would have them checked and completed as ids.
 */
export function findNamedTexts(root: JsonNode | undefined): JsonString[] {
    return findStrings(root, (location) => classifyLocation(location) !== undefined || isComponentText(location));
}

/** The strings in an option list, `App/options/*.json`, that can name a text id: each option's `label`, `description` and `helpText`. */
export function findOptionListTexts(root: JsonNode | undefined): JsonString[] {
    return findStrings(root, ({ path }) => path.length === 2 && typeof path[0] === "number" && OPTION_TEXT_KEYS.some((key) => key === path[1]));
}

/** The strings in `App/ui/footer.json` that can name a text id: each item's `title` and `target`. */
export function findFooterTexts(root: JsonNode | undefined): JsonString[] {
    return findStrings(root, ({ path }) => path.length === 3 && path[0] === "footer" && (path[2] === "title" || path[2] === "target"));
}

/** The string values, not property names, whose location the test accepts, in document order. */
function findStrings(root: JsonNode | undefined, accepts: (location: JsonLocation) => boolean): JsonString[] {
    const found: JsonString[] = [];
    visitStrings(root, (location) => {
        if (!location.isKey && accepts(location)) {
            found.push(location.node as JsonString);
        }
    });
    return found;
}

/** The string at the offset, whatever it is, for hovers that work on any id in the layout. */
export function findStringAt(root: JsonNode | undefined, offset: number): JsonString | undefined {
    const location = findLocationAt(root, offset);
    return location && !location.isKey && location.node.type === "string" ? location.node : undefined;
}

function isTextExpression(items: JsonNode[]): boolean {
    const [name] = items;
    return name?.type === "string" && name.value === "text";
}

/**
 * The ids in `resourceBindings` that neither the app nor the package has, which the components package shows as nothing
 * or as the id itself. Only `resourceBindings`: elsewhere app-frontend shows a string it does not know as literal text.
 */
export function findMissingReferences(root: JsonNode | undefined, has: (id: string) => boolean): TextReference[] {
    return findReferences(root).filter(
        (reference) => reference.kind === "resourceBindings" && TEXT_ID_PATTERN.test(reference.node.value) && !has(reference.node.value)
    );
}
