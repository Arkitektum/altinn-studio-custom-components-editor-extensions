import { findFooterTexts, findNamedTexts, findOptionListTexts } from "./textReferences.ts";
import { isValidJson, parseJsonTree } from "./jsonTree.ts";
import type { AppTexts } from "./appTexts.ts";
import type { JsonString } from "./jsonTree.ts";
import { basename } from "node:path";
import { entryIds } from "./resourceCopies.ts";

/**
 * The entries of an app's resource file whose text nothing uses, by the rules the statistics page's resource usage list
 * follows: only ids the components package does not have count, since an app's text for one of the package's ids is an
 * override the package reads. Such an id is in use when a layout, the footer, an option list or the process names it,
 * when Altinn reads it itself, when it is the name of one of the app's pages, which Altinn shows as that page's title,
 * or when a component the app places builds it from the form data.
 *
 * Nothing here reads files. The caller hands over the package's rules and the app's files.
 */

/** The components package's `textUsageRules.json`, published since the version after 17.16.0. */
export interface TextUsageRules {
    /** Ids Altinn reads itself or has a text of its own for. */
    answeredByAltinn: Set<string>;
    /** For each tag name, the ids that component builds from the form data. */
    formDataResourceIdPatterns: Map<string, RegExp>;
}

/** A file of an app, with its current text. */
export interface AppFile {
    path: string;
    text: string;
}

/** The files of an app that can name a text id. A file the app does not have is left out. */
export interface TextUseSources {
    layouts: AppFile[];
    /** `App/ui/footer.json`. */
    footer?: AppFile;
    /** Each `App/options/*.json`. */
    optionLists: AppFile[];
    /** `App/config/process/process.bpmn`. */
    process?: AppFile;
}

/** A place in a file that names a text id: the id, and where it is written, quotes included in a JSON file. */
export interface NamedText {
    value: string;
    offset: number;
    length: number;
    /** Whether the id is written in full. Only a JSON string still being typed is not. */
    closed: boolean;
}

/** The ids of the PDF file names the process makes, as the components package's API reads them. */
function findProcessTexts(process: string): NamedText[] {
    const key = /(<(?:[\w.-]+:)?filenameTextResourceKey>\s*)([^<]*?)\s*<\//g;
    return [...process.matchAll(key)].map((match) => ({
        value: match[2]!,
        offset: match.index + match[1]!.length,
        length: match[2]!.length,
        closed: true
    }));
}

/** Every place outside the layouts that names a text id, with its file: the footer, the option lists and the process. */
export function findTextsOutsideLayouts(sources: TextUseSources): (NamedText & { file: AppFile })[] {
    const { footer, optionLists, process } = sources;
    const inFile = (file: AppFile, texts: NamedText[]) => texts.map(({ value, offset, length, closed }) => ({ value, offset, length, closed, file }));
    return [
        ...(footer ? inFile(footer, findFooterTexts(parseJsonTree(footer.text))) : []),
        ...optionLists.flatMap((list) => inFile(list, findOptionListTexts(parseJsonTree(list.text)))),
        ...(process ? inFile(process, findProcessTexts(process.text)) : [])
    ];
}

/** The rules from the file's text, or undefined when it is not valid JSON of that shape. A pattern that does not compile is left out. */
export function parseTextUsageRules(text: string): TextUsageRules | undefined {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return undefined;
    }
    const answered = isObject(parsed) ? parsed.answeredByAltinn : undefined;
    const patterns = isObject(parsed) ? parsed.formDataResourceIdPatterns : undefined;
    if (!Array.isArray(answered) || !answered.every((id) => typeof id === "string") || !isObject(patterns)) {
        return undefined;
    }
    const formDataResourceIdPatterns: Map<string, RegExp> = new Map();
    for (const [tagName, source] of Object.entries(patterns)) {
        const pattern = typeof source === "string" ? compile(source) : undefined;
        if (pattern) {
            formDataResourceIdPatterns.set(tagName.toLowerCase(), pattern);
        }
    }
    return { answeredByAltinn: new Set(answered), formDataResourceIdPatterns };
}

/** What the app's files say about its text ids: the ids they name, its page names and the tag names it places. */
export interface TextUses {
    named: Set<string>;
    pageNames: Set<string>;
    tagNames: Set<string>;
    /** Whether every use is known, see {@link isReadInFull}. */
    complete: boolean;
}

/** Whether every layout, the footer and every option list is valid JSON. What comes after an error in one is not read, so a use there is missed. */
export function isReadInFull({ layouts, footer, optionLists }: TextUseSources): boolean {
    return [...layouts, ...optionLists, ...(footer ? [footer] : [])].every((file) => isValidJson(file.text));
}

/** The ids the app's files name, its page names and the tag names of the components it places. */
export function findTextUses(sources: TextUseSources): TextUses {
    const named: Set<string> = new Set();
    const pageNames: Set<string> = new Set();
    const tagNames: Set<string> = new Set();
    for (const { path, text } of sources.layouts) {
        pageNames.add(basename(path).replace(/\.json$/i, ""));
        addStrings(
            findNamedTexts(parseJsonTree(text)).map((node) => node.value),
            named
        );
        const layout = parseOrUndefined(text);
        const components = isObject(layout) && isObject(layout.data) && Array.isArray(layout.data.layout) ? layout.data.layout : [];
        for (const component of components.filter(isObject)) {
            if (typeof component.tagName === "string") {
                tagNames.add(component.tagName.toLowerCase());
            }
        }
    }
    addStrings(
        findTextsOutsideLayouts(sources).map((text) => text.value),
        named
    );
    return { named, pageNames, tagNames, complete: isReadInFull(sources) };
}

/**
 * The id strings of the file's entries that nothing uses. Only with the package's rules: without them an id Altinn reads
 * would look unused, so the caller hints at nothing, and need not read the app's files either. None while one of the app's
 * files is not valid JSON, since its uses are then not all known.
 */
export function findUnusedEntries(text: string, texts: AppTexts, rules: TextUsageRules, uses: TextUses): JsonString[] {
    if (!uses.complete) {
        return [];
    }
    const placedPatterns = [...rules.formDataResourceIdPatterns].filter(([tagName]) => uses.tagNames.has(tagName)).map(([, pattern]) => pattern);
    return entryIds(text).filter(({ value: id }) => {
        const inPackage = texts.get(id)?.values.some((value) => value.source === "package" || value.packageValue !== undefined) === true;
        return (
            !inPackage &&
            !uses.named.has(id) &&
            !uses.pageNames.has(id) &&
            !rules.answeredByAltinn.has(id) &&
            !placedPatterns.some((pattern) => pattern.test(id))
        );
    });
}

function addStrings(values: string[], named: Set<string>): void {
    for (const value of values) {
        if (value.length > 0) {
            named.add(value);
        }
    }
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOrUndefined(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch {
        return undefined;
    }
}

function compile(source: string): RegExp | undefined {
    try {
        return new RegExp(source);
    } catch {
        return undefined;
    }
}
