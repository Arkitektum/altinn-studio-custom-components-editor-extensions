/**
 * The texts an app's layouts can name: the app's own, in `App/config/texts/resource.{lang}.json`, and those of the
 * components package it has installed. The app's value wins, the same rule the components package and the AltinnApps
 * texts endpoint follow when they merge the two.
 *
 * Nothing here reads files. The caller hands over the file contents, so the same code serves the editor (which reads
 * unsaved changes from open documents) and the tests.
 */

export type TextSource = "app" | "package";

export interface TextValue {
    language: string;
    value: string;
    source: TextSource;
    /** The package's value in this language, when the app has its own value for an id the package also has. */
    packageValue?: string;
}

export interface TextInfo {
    id: string;
    /** One entry per language the app supports that has a value for this id, in the app's language order. */
    values: TextValue[];
}

/** A resource file's location and contents, as read by the caller. */
export interface ResourceFile {
    language: string;
    path: string;
    text: string;
}

export interface AppTextsInput {
    appFiles: ResourceFile[];
    packageFiles: ResourceFile[];
    /** The version of the components package the package files were read from, when known. */
    packageVersion?: string;
}

export interface FileProblem {
    path: string;
    message: string;
}

export interface AppTexts {
    /**
     * The languages the app supports: those it has a resource file for, as app-frontend decides. An app with no
     * resource files at all is given the package's languages instead, so its texts can still be seen.
     */
    languages: string[];
    packageVersion?: string;
    /** Every id from either source, sorted. */
    ids: string[];
    get(id: string): TextInfo | undefined;
    /** The file each source holds a language's texts in. */
    fileFor(source: TextSource, language: string): string | undefined;
    /** Files that could not be read as resource files. Their texts are left out. */
    problems: FileProblem[];
}

const LANGUAGE_ORDER = ["nb", "nn", "en"];

/** Matches `resource.nb.json` and the like, and captures the language. */
export const RESOURCE_FILE_PATTERN = /^resource\.([A-Za-z-]+)\.json$/;

export function buildAppTexts(input: AppTextsInput): AppTexts {
    const problems: FileProblem[] = [];
    const appValues = readFiles(input.appFiles, problems);
    const packageValues = readFiles(input.packageFiles, problems);
    const languages = sortLanguages(
        input.appFiles.length > 0 ? input.appFiles.map((file) => file.language) : input.packageFiles.map((file) => file.language)
    );

    const ids: Set<string> = new Set();
    for (const language of languages) {
        for (const id of appValues.get(language)?.keys() ?? []) {
            ids.add(id);
        }
        for (const id of packageValues.get(language)?.keys() ?? []) {
            ids.add(id);
        }
    }

    const paths = { app: pathsByLanguage(input.appFiles), package: pathsByLanguage(input.packageFiles) };

    return {
        languages,
        packageVersion: input.packageVersion,
        ids: [...ids].sort((a, b) => a.localeCompare(b)),
        problems,
        fileFor: (source, language) => paths[source].get(language),
        get(id) {
            if (!ids.has(id)) {
                return undefined;
            }
            const values: TextValue[] = [];
            for (const language of languages) {
                const appValue = appValues.get(language)?.get(id);
                const packageValue = packageValues.get(language)?.get(id);
                if (appValue !== undefined) {
                    values.push(
                        packageValue === undefined
                            ? { language, value: appValue, source: "app" }
                            : { language, value: appValue, source: "app", packageValue }
                    );
                } else if (packageValue !== undefined) {
                    values.push({ language, value: packageValue, source: "package" });
                }
            }
            return { id, values };
        }
    };
}

/** The value to preview: the preferred language when the id has one there, else the first language that has it. */
export function previewValue(info: TextInfo, preferredLanguage: string): TextValue | undefined {
    return info.values.find((value) => value.language === preferredLanguage) ?? info.values[0];
}

/** nb, nn and en first, as app-frontend offers them, then any other language alphabetically. */
export function sortLanguages(languages: string[]): string[] {
    const rank = (language: string): number => {
        const index = LANGUAGE_ORDER.indexOf(language);
        return index === -1 ? LANGUAGE_ORDER.length : index;
    };
    return [...new Set(languages)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * The offset of an id's entry in a resource file's text, for go to definition: the start of the id's value in
 * `"id": "<id>"`. Undefined when the file does not hold it.
 */
export function findIdOffset(text: string, id: string): number | undefined {
    const pattern = new RegExp(`"id"\\s*:\\s*${escapeRegExp(JSON.stringify(id))}`);
    const match = pattern.exec(text);
    return match ? match.index + match[0].length - JSON.stringify(id).length : undefined;
}

/** Where go to definition leads for one language of an id: its resource file, that file's text, and the id's entry in it. */
export interface DefinitionTarget {
    path: string;
    text: string;
    /** The offset of the id's quoted value in `"id": "<id>"`. */
    offset: number;
    /** The length of that quoted value. */
    length: number;
}

/**
 * The entries of a known id in the resource files its texts come from, the preview language's first, then the app's
 * language order. Each language leads to the file its text was taken from, the app's or the package's. `readText`
 * reads a file, from the editor when it is open there.
 */
export function definitionTargets(
    texts: AppTexts,
    info: TextInfo,
    previewLanguage: string,
    readText: (path: string) => string | undefined
): DefinitionTarget[] {
    const ordered = [...info.values].sort((a, b) => Number(b.language === previewLanguage) - Number(a.language === previewLanguage));
    return ordered.flatMap((value) => {
        const path = texts.fileFor(value.source, value.language);
        const text = path === undefined ? undefined : readText(path);
        const offset = text === undefined ? undefined : findIdOffset(text, info.id);
        return path !== undefined && text !== undefined && offset !== undefined
            ? [{ path, text, offset, length: JSON.stringify(info.id).length }]
            : [];
    });
}

/** Reads `{ "resources": [{ "id", "value" }] }` per language. A later file for a language replaces an earlier one. */
function readFiles(files: ResourceFile[], problems: FileProblem[]): Map<string, Map<string, string>> {
    const byLanguage: Map<string, Map<string, string>> = new Map();
    for (const file of files) {
        const values: Map<string, string> = new Map();
        let parsed: unknown;
        try {
            parsed = JSON.parse(file.text);
        } catch (error) {
            problems.push({ path: file.path, message: `Not valid JSON: ${(error as Error).message}` });
            continue;
        }
        const resources = (parsed as { resources?: unknown } | null)?.resources;
        if (!Array.isArray(resources)) {
            problems.push({ path: file.path, message: 'Has no "resources" list.' });
            continue;
        }
        for (const resource of resources as unknown[]) {
            const { id, value } = (resource ?? {}) as { id?: unknown; value?: unknown };
            if (typeof id === "string" && typeof value === "string") {
                values.set(id, value);
            }
        }
        byLanguage.set(file.language, values);
    }
    return byLanguage;
}

function pathsByLanguage(files: ResourceFile[]): Map<string, string> {
    return new Map(files.map((file) => [file.language, file.path]));
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
