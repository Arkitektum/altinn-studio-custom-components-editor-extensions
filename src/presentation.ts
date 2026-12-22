import type { AppTexts, TextInfo, TextValue } from "./appTexts.ts";
import type { BindingKey, BindingKeyInfo } from "./bindingKeys.ts";
import type { DataBinding, ModelPath } from "./dataModels.ts";
import type { ComponentHover } from "./componentHover.ts";
import type { TextReference } from "./textReferences.ts";
import { previewValue } from "./appTexts.ts";

/** How much of a text a completion row shows before the id beside it. */
export const COMPLETION_TEXT_LENGTH = 60;

const LANGUAGE_NAMES: Record<string, string> = { nb: "Bokmål", nn: "Nynorsk", en: "English" };

/** A text cut to one line of at most `maxLength` characters, for the inline preview and completion details. */
export function shortText(value: string, maxLength: number): string {
    const line = value.replace(/\s+/g, " ").trim();
    return line.length > maxLength ? `${line.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…` : line;
}

/** Where a value comes from, in words. */
export function describeSource(value: TextValue, packageVersion: string | undefined): string {
    const packageName = packageVersion ? `package ${packageVersion}` : "package";
    if (value.source === "package") {
        return `From the components ${packageName}`;
    }
    if (value.packageValue === undefined) {
        return "From the app";
    }
    return value.packageValue === value.value ? `From the app, same as the ${packageName}` : `From the app, replaces the ${packageName}`;
}

/**
 * Where a value comes from, short enough for the Source column of the hover's table: the package's version, `App`, or
 * how the app's text compares with the package's. The detail line of a completion row, which has no column header to
 * explain a bare version, says it in full with `describeSource`.
 */
export function shortSource(value: TextValue, packageVersion: string | undefined): string {
    const packageName = packageVersion ? `v${packageVersion}` : "package";
    if (value.source === "package") {
        return packageVersion ? packageName : "Package";
    }
    if (value.packageValue === undefined) {
        return "App";
    }
    return value.packageValue === value.value ? `App, same as ${packageName}` : `App, replaces ${packageName}`;
}

/** The hover for a known id: every language's value with where it comes from, as Markdown. */
export function hoverMarkdown(info: TextInfo, packageVersion: string | undefined): string {
    const rows = info.values.map((value) => {
        const replaced =
            value.source === "app" && value.packageValue !== undefined && value.packageValue !== value.value
                ? `<br>Package: ${tableCell(value.packageValue)}`
                : "";
        return `| ${languageName(value.language)} | ${tableCell(value.value)}${replaced} | ${shortSource(value, packageVersion)} |`;
    });
    return [`**${escapeMarkdown(info.id)}**`, "", "| Language | Text | Source |", "| --- | --- | --- |", ...rows].join("\n");
}

/** One language's row of a hover, as plain data for editors that cannot show Markdown, such as Visual Studio. */
export interface TextRow {
    language: string;
    text: string;
    /** The package's text, when the app replaces it with a different one. */
    packageText?: string;
    source: string;
}

/** The rows of the hover for a known id, the same as `hoverMarkdown` shows. */
export function textRows(info: TextInfo, packageVersion: string | undefined): TextRow[] {
    return info.values.map((value) => ({
        language: languageName(value.language),
        text: value.value,
        ...(value.source === "app" && value.packageValue !== undefined && value.packageValue !== value.value
            ? { packageText: value.packageValue }
            : {}),
        source: shortSource(value, packageVersion)
    }));
}

/** What a completion row for an id shows, in every editor. */
export interface CompletionEntry {
    id: string;
    /** The row's label: the id's text, shortened, since ids are long and alike. The id sits beside it. */
    text: string;
    /** Typing either the id or words from its text finds the row. */
    filterText: string;
    /** The language shown and where its text comes from. */
    detail?: string;
    info?: TextInfo;
}

export function completionEntry(texts: AppTexts, id: string, previewLanguage: string): CompletionEntry {
    const info = texts.get(id);
    const value = info ? previewValue(info, previewLanguage) : undefined;
    return {
        id,
        text: value ? shortText(value.value, COMPLETION_TEXT_LENGTH) || "(empty)" : id,
        filterText: value ? `${id} ${value.value}` : id,
        ...(value ? { detail: `${languageName(value.language)}: ${describeSource(value, texts.packageVersion)}` } : {}),
        ...(info ? { info } : {})
    };
}

/** A completion row inside `dataModelBindings`: a path with its type, or a data type the app has a model for. */
export interface BindingEntry {
    label: string;
    description: string;
    /** Keeps the model's own order, so a section's fields stay together under it. */
    sortText: string;
}

/**
 * The rows for a string in `dataModelBindings`: the app's data types in an object binding's `dataType`, otherwise every
 * path of the model the binding uses. Empty when the model is not found.
 */
export function bindingEntries(
    binding: DataBinding,
    model: { dataType: string; paths: ModelPath[] } | undefined,
    dataTypes: string[]
): BindingEntry[] {
    const rows =
        binding.kind === "dataType"
            ? dataTypes.map((dataType) => ({ label: dataType, description: "data model" }))
            : (model?.paths ?? []).map((path) => ({ label: path.path, description: path.type }));
    const width = String(rows.length).length;
    return rows.map((row, index) => ({ ...row, sortText: String(index).padStart(width, "0") }));
}

/** The text shown after an id in a layout, in one language, and the tooltip that shows all of them. */
export interface InlinePreview {
    /** Where the preview goes: just after the id's closing quote. */
    offset: number;
    label: string;
    /** Markdown: the hover's table, and which language and source the preview shows. */
    tooltip: string;
}

/**
 * The previews of the known ids among `references`, in `previewLanguage` where the id has it, cut to `maxLength`.
 * `visible`, offsets into the document, limits them to the part the editor shows.
 */
export function inlinePreviews(
    references: TextReference[],
    texts: AppTexts,
    previewLanguage: string,
    maxLength: number,
    visible?: { start: number; end: number }
): InlinePreview[] {
    return references.flatMap((reference) => {
        const end = reference.node.offset + reference.node.length;
        if (visible && (end < visible.start || reference.node.offset > visible.end)) {
            return [];
        }
        const info = texts.get(reference.node.value);
        const value = info ? previewValue(info, previewLanguage) : undefined;
        if (!info || !value) {
            return [];
        }
        return [
            {
                offset: end,
                label: shortText(value.value, Math.max(10, maxLength)) || "(empty)",
                tooltip: `${hoverMarkdown(info, texts.packageVersion)}\n\nShown: ${value.language}, ${describeSource(value, texts.packageVersion).toLowerCase()}`
            }
        ];
    });
}

/** What the hover on a `resourceBindings` key says, before it is laid out as Markdown or as plain lines. */
export interface BindingKeyHover {
    /** The key's path, as the defaults file names it. */
    key: string;
    tagName: string;
    /** Sentences, one per line. */
    notes: string[];
    /** The keys of a group, one line each. */
    groupKeys: string[];
    /** The default id's texts, when the key has a default either source has. */
    defaultInfo?: TextInfo;
}

/**
 * The hover on a `resourceBindings` key: the id the component shows when the layout does not set the key, with its
 * texts, or the defaults of each key in a group. The layout schema already lists the keys a component reads, so this
 * adds what it cannot know: the texts the app would show.
 */
export function bindingKeyHover(key: BindingKey, info: BindingKeyInfo, texts: AppTexts, previewLanguage: string): BindingKeyHover {
    const hover: BindingKeyHover = { key: key.path, tagName: key.tagName, notes: [], groupKeys: [] };
    if (info.kind === "unread") {
        hover.notes.push(`${key.tagName} does not read this key, so it has no effect.`);
    } else if (info.kind === "group") {
        hover.notes.push(`A group of keys, each with its own default:`);
        hover.groupKeys = info.keys.map(({ key: name, defaultId }) => `${name}: ${describeDefault(defaultId, texts, previewLanguage)}`);
    } else if (info.defaultId === null) {
        hover.notes.push("No default: the component shows no text for it unless the layout sets one.");
    } else {
        const defaultInfo = texts.get(info.defaultId);
        hover.notes.push(
            defaultInfo
                ? `Default: "${info.defaultId}".`
                : `Default: "${info.defaultId}", which is not in the app's texts or in the components package.`
        );
        if (key.value?.type === "string" && key.value.value === info.defaultId) {
            hover.notes.push("The layout sets the default id, so this line can be removed.");
        }
        if (defaultInfo) {
            hover.defaultInfo = defaultInfo;
        }
    }
    return hover;
}

export function bindingKeyMarkdown(hover: BindingKeyHover, packageVersion: string | undefined): string {
    return [
        `**${escapeMarkdown(hover.key)}** in ${escapeMarkdown(hover.tagName)}`,
        ...hover.notes.map(escapeMarkdown),
        ...(hover.groupKeys.length > 0 ? [hover.groupKeys.map((line) => `- ${escapeMarkdown(line)}`).join("\n")] : []),
        ...(hover.defaultInfo ? [hoverMarkdown(hover.defaultInfo, packageVersion)] : [])
    ].join("\n\n");
}

/**
 * The hover on a component's `tagName` as lines of plain text, for Visual Studio, whose tooltips cannot show Markdown:
 * its data model bindings, its text keys with their defaults, and the link to its example.
 */
export function componentLines(hover: ComponentHover, texts: AppTexts, previewLanguage: string): string[] {
    return [
        ...(hover.bindings ? ["Data model bindings:", ...hover.bindings.map((line) => `  ${line}`)] : []),
        ...(hover.resourceKeys
            ? hover.resourceKeys.length > 0
                ? [
                      "Text keys (resourceBindings) and their defaults:",
                      ...hover.resourceKeys.map(({ key, defaultId }) => `  ${key}: ${describeDefault(defaultId, texts, previewLanguage)}`)
                  ]
                : ["Reads no text keys."]
            : []),
        `Documentation and example: ${hover.documentationUrl}`
    ];
}

/** The hover on a component's `tagName`, as Markdown: the same as {@link componentLines}, with a heading and a link. */
export function componentMarkdown(hover: ComponentHover, texts: AppTexts, previewLanguage: string): string {
    const list = (lines: string[]) => lines.map((line) => `- ${escapeMarkdown(line)}`).join("\n");
    return [
        `**${escapeMarkdown(hover.tagName)}**`,
        ...(hover.bindings ? [`Data model bindings:\n\n${list(hover.bindings)}`] : []),
        ...(hover.resourceKeys
            ? [
                  hover.resourceKeys.length > 0
                      ? `Text keys (resourceBindings) and their defaults:\n\n${list(hover.resourceKeys.map(({ key, defaultId }) => `${key}: ${describeDefault(defaultId, texts, previewLanguage)}`))}`
                      : "Reads no text keys."
              ]
            : []),
        `[Documentation and example](${hover.documentationUrl})`
    ].join("\n\n");
}

/** A default id and its text in the preview language, for one line of a group. */
function describeDefault(defaultId: string | null, texts: AppTexts, previewLanguage: string): string {
    if (defaultId === null) {
        return "no default";
    }
    const info = texts.get(defaultId);
    const value = info ? previewValue(info, previewLanguage) : undefined;
    return value ? `"${defaultId}", ${shortText(value.value, COMPLETION_TEXT_LENGTH) || "(empty)"}` : `"${defaultId}"`;
}

/** The hint for a known id that has no text in some of the app's languages. */
export function untranslatedMessage(id: string, languages: string[]): string {
    return `"${id}" has no ${listLanguages(languages, "or")} text, in the app or in the components package.`;
}

/** The hint for an id whose app text is the package's, word for word, in some languages. */
export function copiedMessage(id: string, languages: string[]): string {
    const plural = languages.length > 1;
    return `The app's ${listLanguages(languages, "and")} ${plural ? "texts" : "text"} for "${id}" ${plural ? "are" : "is"} the same as the components package's, so the app's copy can be removed from ${plural ? "its resource files" : "its resource file"}.`;
}

/** The hint on an entry of the app's resource file that is the package's text word for word. */
export function copiedEntryMessage(id: string, language: string): string {
    return `The components package has the same ${languageName(language)} text for "${id}", so the app's copy can be removed.`;
}

/** The hint on an entry of the app's resource file that nothing uses. */
export function unusedEntryMessage(id: string): string {
    return `Nothing uses "${id}": no layout, footer, option list or process of the app names it, and Altinn does not read it.`;
}

/**
 * The hint on an app-only id whose texts the package already has under an id of its own, in a layout and in the app's
 * resource files. `namedOutsideLayouts` adds that the footer, an option list or the process names it too.
 */
export function duplicateMessage(id: string, packageIds: string[], namedOutsideLayouts: boolean): string {
    const named = packageIds.map((packageId) => `"${packageId}"`);
    const list = named.length > 1 ? `${named.slice(0, -1).join(", ")} or ${named[named.length - 1]}` : named[0];
    const outside = namedOutsideLayouts ? " The footer, an option list or the process names it too, so change those by hand." : "";
    return `The components package has the same text as "${id}" under ${list}, so the app can use the package's id and remove its own text.${outside}`;
}

/**
 * The hint on an entry of the app's resource file whose text is close to one the package has under an id of its own:
 * each such id with its text, closest first.
 */
export function nearMatchMessage(id: string, language: string, matches: { packageId: string; text: string }[]): string {
    const listed = matches.map((match) => `"${match.packageId}" ("${shortText(match.text, 60)}")`);
    const list = listed.length > 1 ? `${listed.slice(0, -1).join(", ")} or ${listed[listed.length - 1]}` : listed[0];
    return `The components package has a ${languageName(language)} text close to "${id}" under ${list}. If one of them says what you mean, the layouts can use the package's id instead.`;
}

/** The quick fix that switches the layouts to a package id and removes the app's entries for its own. */
export function usePackageIdTitle(id: string, packageId: string): string {
    return `Use the package's "${packageId}" instead of "${id}"`;
}

/** The hint on the components package's version in an app's package.json when a newer one is out. */
export function packageVersionMessage(current: string, latest: string): string {
    return `Version ${latest} of the components package is out, and this app is on ${current}. Updating brings the package's fixes and the hints in this extension that need a newer package; build the app afterwards so wwwroot gets the new files.`;
}

/** The quick fix that removes one copied entry. */
export function removeCopyTitle(id: string): string {
    return `Remove the app's copy of "${id}"`;
}

/** The quick fix that removes every copied entry in a file. */
export function removeAllCopiesTitle(count: number): string {
    return `Remove all ${count} copies of package texts from this file`;
}

/** Language names in a sentence: `Bokmål`, `Bokmål or Nynorsk`, `Bokmål, Nynorsk or English`. */
function listLanguages(languages: string[], conjunction: "and" | "or"): string {
    const names = languages.map(languageName);
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} ${conjunction} ${names[names.length - 1]}` : (names[0] ?? "");
}

/**
 * Which layouts name an entry's id, under its hover in a resource file. Only layouts are counted, so a text with none can
 * still be used elsewhere, as a page name for one.
 */
export function entryUsageMessage(layouts: string[]): string {
    if (layouts.length === 0) {
        return "No layout of the app names it.";
    }
    return `Named in ${layouts.length === 1 ? "1 layout" : `${layouts.length} layouts`}: ${layouts.join(", ")}.`;
}

/** The hover on an entry's id in an app's resource file: the same table as in a layout, and the layouts that name it. */
export function entryHoverMarkdown(info: TextInfo, layouts: string[], packageVersion: string | undefined): string {
    return `${hoverMarkdown(info, packageVersion)}\n\n${escapeMarkdown(entryUsageMessage(layouts))}`;
}

/** The warning on a `dataModelBindings` path the data model does not have. */
export function unknownPathMessage(path: string, dataType: string): string {
    return `"${path}" is not in the ${dataType} data model, so the component has nothing to read there.`;
}

/** The hover and the warning for an id in `resourceBindings` that neither the app nor the package has. */
export function missingMessage(id: string): string {
    return `"${id}" is not in the app's texts or in the components package, so the component shows nothing or the id itself.`;
}

export function languageName(language: string): string {
    return LANGUAGE_NAMES[language] ?? language;
}

/** A value made safe for one Markdown table cell: Markdown characters and pipes escaped, line breaks kept as <br>, empty shown as such. */
function tableCell(value: string): string {
    if (value === "") {
        return "_(empty)_";
    }
    return escapeMarkdown(value).replace(/\r?\n/g, "<br>");
}

/** Backslash-escapes Markdown characters, the backslash itself and the table pipe included, in one pass. */
function escapeMarkdown(value: string): string {
    return value.replace(/[\\`*_{}[\]<>#|]/g, "\\$&");
}
