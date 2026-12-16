import type { AppTexts } from "./appTexts.ts";
import type { JsonString } from "./jsonTree.ts";
import { basename } from "node:path";
import { entryIds } from "./resourceCopies.ts";
import { findReferences } from "./textReferences.ts";
import { parseJsonTree } from "./jsonTree.ts";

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

/** The files of an app that can name a text id, with their current text. A file the app does not have is left out. */
export interface TextUseSources {
    layouts: { path: string; text: string }[];
    /** `App/ui/footer.json`. */
    footer?: string;
    /** Each `App/options/*.json`. */
    optionLists: string[];
    /** `App/config/process/process.bpmn`. */
    process?: string;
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
}

/** The ids the app's files name, its page names and the tag names of the components it places. */
export function findTextUses(sources: TextUseSources): TextUses {
    const named: Set<string> = new Set();
    const pageNames: Set<string> = new Set();
    const tagNames: Set<string> = new Set();
    for (const { path, text } of sources.layouts) {
        pageNames.add(basename(path).replace(/\.json$/i, ""));
        for (const reference of findReferences(parseJsonTree(text))) {
            named.add(reference.node.value);
        }
        const layout = parseOrUndefined(text);
        const components = isObject(layout) && isObject(layout.data) && Array.isArray(layout.data.layout) ? layout.data.layout : [];
        for (const component of components.filter(isObject)) {
            if (typeof component.tagName === "string") {
                tagNames.add(component.tagName.toLowerCase());
            }
            // The options of one of Altinn's own components, written in the layout.
            addOptionTexts(component.options, named);
        }
    }
    const footer = sources.footer === undefined ? undefined : parseOrUndefined(sources.footer);
    for (const item of isObject(footer) && Array.isArray(footer.footer) ? footer.footer.filter(isObject) : []) {
        addStrings([item.title, item.target], named);
    }
    for (const optionList of sources.optionLists) {
        addOptionTexts(parseOrUndefined(optionList), named);
    }
    // The PDF file names the process makes, as the components package's API reads them.
    for (const match of (sources.process ?? "").matchAll(/<(?:[\w.-]+:)?filenameTextResourceKey>\s*([^<]*?)\s*<\//g)) {
        addStrings([match[1]], named);
    }
    return { named, pageNames, tagNames };
}

/**
 * The id strings of the file's entries that nothing uses. Only with the package's rules: without them an id Altinn reads
 * would look unused, so the caller hints at nothing, and need not read the app's files either.
 */
export function findUnusedEntries(text: string, texts: AppTexts, rules: TextUsageRules, uses: TextUses): JsonString[] {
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

function addOptionTexts(options: unknown, named: Set<string>): void {
    for (const option of Array.isArray(options) ? options.filter(isObject) : []) {
        addStrings([option.label, option.description, option.helpText], named);
    }
}

function addStrings(values: unknown[], named: Set<string>): void {
    for (const value of values) {
        if (typeof value === "string" && value.length > 0) {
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
