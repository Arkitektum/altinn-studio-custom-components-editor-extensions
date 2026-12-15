import { TEXT_ID_PATTERN, findReferences } from "./textReferences.ts";
import type { AppTexts } from "./appTexts.ts";
import { findIdOffset } from "./appTexts.ts";
import { parseJsonTree } from "./jsonTree.ts";

/**
 * Renaming a text id of the app's own: every reference to it in the app's layouts, and its entry in each of the app's
 * resource files. An id the components package has is not renamed: the app would only rename its own copy, and the
 * layouts would then name an id the package does not have, so the package's text would be lost.
 *
 * Nothing here reads files. The caller hands over the texts, from the editor where a file is open there.
 */

/** A replacement in a file's text. */
export interface TextEdit {
    offset: number;
    length: number;
    newText: string;
}

/** The replacements in one file, with the text they apply to, so the caller can turn offsets into positions. */
export interface FileEdits {
    path: string;
    text: string;
    edits: TextEdit[];
}

/** Why an id cannot be renamed, or undefined when it can. */
export function renameRefusal(texts: AppTexts, id: string): string | undefined {
    const info = texts.get(id);
    if (!info) {
        return `"${id}" is not in the app's texts, so there is nothing to rename.`;
    }
    if (info.values.some((value) => value.source === "package" || value.packageValue !== undefined)) {
        return `"${id}" is in the components package. Renaming it here would only rename the app's copy, and the layouts would lose the package's text.`;
    }
    return undefined;
}

/** Why a new id cannot be used, or undefined when it can. */
export function newIdRefusal(texts: AppTexts, id: string, newId: string): string | undefined {
    if (newId === id) {
        return `The new id is the same as "${id}".`;
    }
    if (!TEXT_ID_PATTERN.test(newId)) {
        return `"${newId}" is not a text id: use letters, digits, _ and -, in at least two parts joined by dots.`;
    }
    if (texts.get(newId)) {
        return `"${newId}" is already in the app's texts or in the components package.`;
    }
    return undefined;
}

/**
 * The replacements that rename `id` to `newId`: each reference in the layouts (closed strings only, so a half-typed one
 * is left alone) and the id of its entry in each resource file. Files with nothing to change are left out.
 */
export function renameEdits(
    id: string,
    newId: string,
    layouts: { path: string; text: string }[],
    resourceFiles: { path: string; text: string }[]
): FileEdits[] {
    const quoted = JSON.stringify(newId);
    const inLayouts = layouts.map(({ path, text }) => ({
        path,
        text,
        edits: findReferences(parseJsonTree(text))
            .filter((reference) => reference.node.value === id && reference.node.closed)
            .map((reference) => ({ offset: reference.node.offset, length: reference.node.length, newText: quoted }))
    }));
    const inResources = resourceFiles.map(({ path, text }) => {
        const offset = findIdOffset(text, id);
        return { path, text, edits: offset === undefined ? [] : [{ offset, length: JSON.stringify(id).length, newText: quoted }] };
    });
    return [...inLayouts, ...inResources].filter((file) => file.edits.length > 0);
}

/**
 * The edits that rename `id` to `newId` across an app, or why it cannot be done. The resource files are the app's own,
 * one per language it has.
 */
export function planRename(
    texts: AppTexts,
    layouts: { path: string; text: string }[],
    readText: (path: string) => string | undefined,
    id: string,
    newId: string
): { refusal: string } | { files: FileEdits[] } {
    const refusal = renameRefusal(texts, id) ?? newIdRefusal(texts, id, newId);
    if (refusal) {
        return { refusal };
    }
    const resourceFiles = texts.languages.flatMap((language) => {
        const path = texts.fileFor("app", language);
        const text = path === undefined ? undefined : readText(path);
        return path !== undefined && text !== undefined ? [{ path, text }] : [];
    });
    return { files: renameEdits(id, newId, layouts, resourceFiles) };
}
