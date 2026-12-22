import type { AppTexts, TextInfo } from "./appTexts.ts";
import type { JsonNode, JsonString } from "./jsonTree.ts";
import { basename, dirname } from "node:path";
import { findNamedTexts, findReferenceAt, findStringAt } from "./textReferences.ts";
import { definitionTargets } from "./appTexts.ts";
import { entryIdAt } from "./resourceCopies.ts";
import { parseJsonTree } from "./jsonTree.ts";

/**
 * Where a text id is used: every reference to it in an app's layouts, for find all references, and for rename, which
 * replaces the same strings. With its declarations, also its entries in the resource files its texts come from.
 *
 * Nothing here reads files. The caller hands over the layouts, from the editor where a file is open there.
 */

/** A place in a file's text, with the text, so the caller can turn the offset into a position. */
export interface Usage {
    path: string;
    text: string;
    offset: number;
    length: number;
}

/**
 * Every use of `id` in the layouts, in their order and then in document order: the text references and the texts of
 * options written in a layout. Only closed strings count, so a half-typed one is left out.
 */
export function layoutUsages(id: string, layouts: { path: string; text: string }[]): Usage[] {
    return layouts.flatMap(({ path, text }) =>
        findNamedTexts(parseJsonTree(text))
            .filter((node) => node.value === id && node.closed)
            .map((node) => ({ path, text, offset: node.offset, length: node.length }))
    );
}

/**
 * What find all references lists for `id`: its entries in the resource files first when the declarations are asked for
 * (the preview language's first, as go to definition orders them), then every use in the app's layouts.
 */
export function referenceLocations(
    id: string,
    texts: AppTexts,
    layouts: { path: string; text: string }[],
    options: { includeDeclaration: boolean; previewLanguage: string; readText: (path: string) => string | undefined }
): Usage[] {
    const info = texts.get(id);
    const declarations = options.includeDeclaration && info ? definitionTargets(texts, info, options.previewLanguage, options.readText) : [];
    return [...declarations, ...layoutUsages(id, layouts)];
}

/**
 * The id find all references is asked about in a layout: a string that is a known id anywhere, as go to definition
 * takes, or any closed text reference, known or not, so the other uses of a mistyped id can be found too.
 */
export function referenceIdInLayout(tree: JsonNode | undefined, offset: number, texts: AppTexts): string | undefined {
    const node = findStringAt(tree, offset);
    if (node && texts.get(node.value)) {
        return node.value;
    }
    const reference = findReferenceAt(tree, offset);
    return reference?.node.closed ? reference.node.value : undefined;
}

/** The id of the entry in an app's resource file whose id string the offset is on, or undefined. */
export function referenceIdInResourceFile(text: string, offset: number): string | undefined {
    return entryIdAt(text, offset)?.value;
}

/**
 * A layout's name for a list: its file name and layout set, `Page.json (form)`, or only the file name for an app without
 * layout sets, whose layouts are directly in `App/ui/layouts`.
 */
export function layoutLabel(path: string): string {
    const set = basename(dirname(dirname(path)));
    return set === "ui" ? basename(path) : `${basename(path)} (${set})`;
}

/** An entry in an app's resource file, for its hover: its id string, what the id says, and the layouts that name it. */
export interface EntryUsage {
    idNode: JsonString;
    info: TextInfo;
    /** {@link layoutLabel} of each layout that names the id, each once, in the layouts' order. */
    layouts: string[];
}

/** The entry whose id string the offset is on, or undefined anywhere else and in a file that is not valid JSON. */
export function entryUsage(text: string, offset: number, texts: AppTexts, layouts: { path: string; text: string }[]): EntryUsage | undefined {
    const idNode = entryIdAt(text, offset);
    const info = idNode ? texts.get(idNode.value) : undefined;
    if (!idNode || !info) {
        return undefined;
    }
    return { idNode, info, layouts: [...new Set(layoutUsages(idNode.value, layouts).map((usage) => layoutLabel(usage.path)))] };
}
