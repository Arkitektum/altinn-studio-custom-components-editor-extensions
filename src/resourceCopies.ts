import type { JsonNode, JsonObject, JsonString } from "./jsonTree.ts";
import type { AppTexts } from "./appTexts.ts";
import type { TextEdit } from "./rename.ts";
import { parseJsonTree } from "./jsonTree.ts";

/**
 * The entries of an app's resource file that copy the components package word for word: the same id and the same text
 * in the file's language. The app's copy can be removed and the package's text is used instead, which is how shared
 * texts are meant to live.
 *
 * Nothing here reads files. The caller hands over the file's text and the app's merged texts.
 */

/** A copied entry: its id string, for the hint, and its place among the file's entries, for removing it. */
export interface CopiedEntry {
    id: string;
    idNode: JsonString;
    index: number;
}

/**
 * A resource file's `resources` array and its entries, in order, or undefined when the file is not valid JSON of that
 * shape.
 */
function resourceEntries(text: string): { list: JsonNode; entries: JsonObject[] } | undefined {
    try {
        JSON.parse(text);
    } catch {
        // Only a whole file is changed, never one in the middle of an edit.
        return undefined;
    }
    const root = parseJsonTree(text);
    const resources = root?.type === "object" ? root.properties.find((property) => property.key.value === "resources")?.value : undefined;
    return resources?.type === "array" && resources.items.every((item): item is JsonObject => item.type === "object")
        ? { list: resources, entries: resources.items }
        : undefined;
}

/** The entries of the file, in `language`, whose text is the package's for the same id, word for word. */
export function findCopiedEntries(text: string, language: string, texts: AppTexts): CopiedEntry[] {
    return (resourceEntries(text)?.entries ?? []).flatMap((entry, index) => {
        const idNode = stringValue(entry, "id");
        const value = idNode ? texts.get(idNode.value)?.values.find((candidate) => candidate.language === language) : undefined;
        // The package has a text for the id in this language, and this entry's own text is the same.
        return idNode && value?.packageValue !== undefined && value.packageValue === stringValue(entry, "value")?.value
            ? [{ id: idNode.value, idNode, index }]
            : [];
    });
}

/**
 * The edits that remove the entries at `indexes` from the file's `resources`, each with its comma, so the file stays
 * valid JSON in its own layout. An entry is cut up to the next one. A run of entries at the end is cut from the end of
 * the entry before it, and an array emptied completely becomes `[]`. Edits never overlap.
 */
export function removalEdits(text: string, indexes: number[]): TextEdit[] {
    const found = resourceEntries(text);
    if (!found) {
        return [];
    }
    const { list, entries } = found;
    // An index past the end matches no entry and is left out below with the others after the trailing run.
    const removed = new Set(indexes.filter((index) => index >= 0));
    let trailing = entries.length;
    while (trailing > 0 && removed.has(trailing - 1)) {
        trailing--;
    }
    const end = (entry: JsonNode): number => entry.offset + entry.length;
    const edits: TextEdit[] = [...removed]
        .filter((index) => index < trailing)
        .sort((a, b) => a - b)
        .map((index) => ({ offset: entries[index]!.offset, length: entries[index + 1]!.offset - entries[index]!.offset, newText: "" }));
    if (trailing === 0 && entries.length > 0) {
        // Every entry goes: the brackets are left with nothing between them.
        edits.push({ offset: list.offset + 1, length: list.length - 2, newText: "" });
    } else if (trailing < entries.length) {
        const from = end(entries[trailing - 1]!);
        edits.push({ offset: from, length: end(entries[entries.length - 1]!) - from, newText: "" });
    }
    return edits;
}

/** The id string of each entry of the file, in order, or none when the file is not valid JSON of a resource file's shape. */
export function entryIds(text: string): JsonString[] {
    return (resourceEntries(text)?.entries ?? []).flatMap((entry) => {
        const idNode = stringValue(entry, "id");
        return idNode ? [idNode] : [];
    });
}

/** The place among the file's entries of each entry with this id, in order, or none when the file is not valid JSON of a resource file's shape. */
export function entryIndexes(text: string, id: string): number[] {
    return (resourceEntries(text)?.entries ?? []).flatMap((entry, index) => (stringValue(entry, "id")?.value === id ? [index] : []));
}

/** The id string of the entry the offset is in, when it is on that string, or undefined anywhere else. */
export function entryIdAt(text: string, offset: number): JsonString | undefined {
    return (resourceEntries(text)?.entries ?? [])
        .map((entry) => stringValue(entry, "id"))
        .find((idNode) => idNode !== undefined && offset >= idNode.offset && offset <= idNode.offset + idNode.length);
}

function stringValue(entry: JsonObject, name: string): JsonString | undefined {
    const value = entry.properties.find((property) => property.key.value === name)?.value;
    return value?.type === "string" ? value : undefined;
}
