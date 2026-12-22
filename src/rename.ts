import type { AppFile, TextUseSources } from "./unusedTexts.ts";
import type { AppTexts } from "./appTexts.ts";
import { TEXT_ID_PATTERN } from "./textReferences.ts";
import { basename } from "node:path";
import { entryIds } from "./resourceCopies.ts";
import { findTextsOutsideLayouts } from "./unusedTexts.ts";
import { isValidJson } from "./jsonTree.ts";
import { layoutUsages } from "./textUsages.ts";

/**
 * Renaming a text id of the app's own: every use of it in the app's layouts, footer, option lists and process, and its
 * entries in each of the app's resource files. An id the components package has is not renamed: the app would only rename its own copy, and the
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
 * Why nothing can be renamed while one of the files is not valid JSON, or undefined when all are. What comes after the
 * error is not read, so a use there would keep the old id.
 */
export function unreadableRefusal(files: AppFile[]): string | undefined {
    const broken = files.find((file) => !isValidJson(file.text));
    return broken && `${basename(broken.path)} is not valid JSON, so uses of the id in it could be missed. Fix it and rename again.`;
}

/**
 * The replacements that rename `id` to `newId`: each use in the layouts, the footer, the option lists and the process
 * (closed strings only, so a half-typed one is left alone) and the id of each of its entries in the resource files.
 * Files with nothing to change are left out.
 */
export function renameEdits(id: string, newId: string, sources: TextUseSources, resourceFiles: AppFile[]): FileEdits[] {
    const quoted = JSON.stringify(newId);
    // The same strings find all references lists.
    const inLayouts = layoutUsages(id, sources.layouts).map(({ path, text, offset, length }) => ({ file: { path, text }, offset, length }));
    const outsideLayouts = findTextsOutsideLayouts(sources).filter((text) => text.value === id && text.closed);
    const entries = resourceFiles.flatMap((file) =>
        entryIds(file.text)
            .filter((idNode) => idNode.value === id && idNode.closed)
            .map(({ offset, length }) => ({ file, offset, length }))
    );
    const byPath: Map<string, FileEdits> = new Map();
    for (const { file, offset, length } of [...inLayouts, ...outsideLayouts, ...entries]) {
        const edits = byPath.get(file.path) ?? { path: file.path, text: file.text, edits: [] };
        byPath.set(file.path, edits);
        // Quoted in the JSON files. In the process the id stands on its own between two tags.
        edits.edits.push({ offset, length, newText: file === sources.process ? newId : quoted });
    }
    return [...byPath.values()];
}

/**
 * The edits that rename `id` to `newId` across an app, or why it cannot be done. The resource files are the app's own,
 * one per language it has.
 */
export function planRename(
    texts: AppTexts,
    sources: TextUseSources,
    readText: (path: string) => string | undefined,
    id: string,
    newId: string
): { refusal: string } | { files: FileEdits[] } {
    const resourceFiles = texts.languages.flatMap((language) => {
        const path = texts.fileFor("app", language);
        const text = path === undefined ? undefined : readText(path);
        return path !== undefined && text !== undefined ? [{ path, text }] : [];
    });
    const jsonFiles = [...sources.layouts, ...(sources.footer ? [sources.footer] : []), ...sources.optionLists, ...resourceFiles];
    const refusal = renameRefusal(texts, id) ?? newIdRefusal(texts, id, newId) ?? unreadableRefusal(jsonFiles);
    return refusal ? { refusal } : { files: renameEdits(id, newId, sources, resourceFiles) };
}
