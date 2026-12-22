import type { AppTexts, TextInfo } from "./appTexts.ts";
import type { FileEdits, TextEdit } from "./rename.ts";
import type { TextUsageRules, TextUseSources } from "./unusedTexts.ts";
import { entryIds, entryIndexes, removalEdits } from "./resourceCopies.ts";
import type { JsonString } from "./jsonTree.ts";
import { findTextUses } from "./unusedTexts.ts";
import { layoutUsages } from "./textUsages.ts";

/**
 * The app's own text ids whose texts the components package already has under an id of its own: in every language the
 * app has a text for the id, one package id has exactly the same text. The layouts can name the package's id instead,
 * and the app's entries can go, which is how shared texts are meant to live.
 *
 * Nothing here reads files. The caller hands over the app's texts, the package's rules and the app's files.
 */

export interface PackageDuplicate {
    id: string;
    /** The package ids that show the same text in each language the app has a text for `id` in, sorted. */
    packageIds: string[];
    /**
     * Whether only layouts name the id, so switching them to a package id and removing the app's entries leaves nothing
     * behind. Only known with the package's rules, since without them an id Altinn reads itself cannot be told apart, and
     * only while every layout is valid JSON, since what comes after an error in one is not read.
     */
    replaceable: boolean;
    /** Whether the footer, an option list or the process names the id. Those are not changed by the quick fix. */
    namedOutsideLayouts: boolean;
}

/**
 * Every app-only id with a package duplicate. Without the package's rules each such id is listed but none is
 * replaceable. With them, an id Altinn reads itself, a page name and an id a placed component builds from the form data
 * are left out, since the app cannot switch those to another id.
 */
export function findPackageDuplicates(texts: AppTexts, rules?: TextUsageRules, sources?: TextUseSources): Map<string, PackageDuplicate> {
    const byText = packageIdsByText(texts);
    const fixed = fixedIds(rules, sources);
    const outside = rules && sources ? findTextUses({ ...sources, layouts: [] }).named : undefined;
    const allUsesKnown = outside !== undefined && sources?.layouts.every((layout) => isValidJson(layout.text)) === true;
    const found: Map<string, PackageDuplicate> = new Map();
    for (const id of texts.ids) {
        const info = texts.get(id);
        if (!info || !isAppOnly(info) || !info.values.some((value) => value.value !== "")) {
            continue;
        }
        const [first, ...rest] = info.values;
        const packageIds = (byText.get(first!.language)?.get(first!.value) ?? []).filter((packageId) =>
            rest.every((value) => packageText(texts.get(packageId), value.language) === value.value)
        );
        if (packageIds.length === 0) {
            continue;
        }
        if (fixed(id)) {
            continue;
        }
        const namedOutsideLayouts = outside?.has(id) === true;
        found.set(id, { id, packageIds, replaceable: allUsesKnown && !namedOutsideLayouts, namedOutsideLayouts });
    }
    return found;
}

/**
 * Whether an id is one the app cannot switch to another: one Altinn reads itself, a page name, or one a placed component
 * builds from the form data. Only known with the package's rules and the app's files; without them no id is.
 */
export function fixedIds(rules?: TextUsageRules, sources?: TextUseSources): (id: string) => boolean {
    if (!rules || !sources) {
        return () => false;
    }
    const uses = findTextUses(sources);
    const placed = [...rules.formDataResourceIdPatterns].filter(([tagName]) => uses.tagNames.has(tagName)).map(([, pattern]) => pattern);
    return (id) => rules.answeredByAltinn.has(id) || uses.pageNames.has(id) || placed.some((pattern) => pattern.test(id));
}

/** The id strings of the entries in a resource file whose id has a package duplicate, in order. */
export function duplicateEntryIds(text: string, duplicates: Map<string, PackageDuplicate>): JsonString[] {
    return entryIds(text).filter((idNode) => duplicates.has(idNode.value));
}

/**
 * The edits that switch every use of `id` in the layouts over to `packageId` and remove the entries for `id` from each of
 * the app's resource files. Files with nothing to change are left out.
 */
export function usePackageIdEdits(
    id: string,
    packageId: string,
    layouts: { path: string; text: string }[],
    resourceFiles: { path: string; text: string }[]
): FileEdits[] {
    const quoted = JSON.stringify(packageId);
    const usages = layoutUsages(id, layouts);
    const inLayouts = layouts.map(({ path, text }) => ({
        path,
        text,
        edits: usages
            .filter((usage) => usage.path === path)
            .map((usage): TextEdit => ({ offset: usage.offset, length: usage.length, newText: quoted }))
    }));
    const inResources = resourceFiles.map(({ path, text }) => ({ path, text, edits: removalEdits(text, entryIndexes(text, id)) }));
    return [...inLayouts, ...inResources].filter((file) => file.edits.length > 0);
}

/** {@link usePackageIdEdits} across an app: its layouts and its own resource file in each language. */
export function planUsePackageId(
    texts: AppTexts,
    layouts: { path: string; text: string }[],
    readText: (path: string) => string | undefined,
    id: string,
    packageId: string
): FileEdits[] {
    const resourceFiles = texts.languages.flatMap((language) => {
        const path = texts.fileFor("app", language);
        const text = path === undefined ? undefined : readText(path);
        return path !== undefined && text !== undefined ? [{ path, text }] : [];
    });
    return usePackageIdEdits(id, packageId, layouts, resourceFiles);
}

function isValidJson(text: string): boolean {
    try {
        JSON.parse(text);
        return true;
    } catch {
        return false;
    }
}

/** Whether only the app has the id: no text for it comes from the package, in any language. */
export function isAppOnly(info: TextInfo): boolean {
    return info.values.every((value) => value.source === "app" && value.packageValue === undefined);
}

/**
 * What a package id shows in a language: the app's text where the app replaces it, since that is what a layout naming
 * the id gets, else the package's. Undefined when the package has no text for it in that language.
 */
export function packageText(info: TextInfo | undefined, language: string): string | undefined {
    const value = info?.values.find((candidate) => candidate.language === language);
    return value && (value.source === "package" || value.packageValue !== undefined) ? value.value : undefined;
}

/** For each language, the package ids that show each text, sorted. */
export function packageIdsByText(texts: AppTexts): Map<string, Map<string, string[]>> {
    const byText: Map<string, Map<string, string[]>> = new Map();
    for (const id of texts.ids) {
        const info = texts.get(id);
        for (const value of info?.values ?? []) {
            const text = packageText(info, value.language);
            if (text === undefined) {
                continue;
            }
            const inLanguage = byText.get(value.language) ?? new Map<string, string[]>();
            byText.set(value.language, inLanguage);
            inLanguage.set(text, [...(inLanguage.get(text) ?? []), id]);
        }
    }
    return byText;
}
