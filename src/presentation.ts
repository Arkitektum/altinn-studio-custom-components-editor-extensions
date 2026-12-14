import type { AppTexts, TextInfo, TextValue } from "./appTexts.ts";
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

/** The hover for an id neither source has, written where the components package reads it. */
export function missingMessage(id: string): string {
    return `"${id}" is not in the app's texts or in the components package, so the component shows nothing or the id itself.`;
}

export function languageName(language: string): string {
    return LANGUAGE_NAMES[language] ?? language;
}

/** A value made safe for one Markdown table cell: pipes escaped, line breaks kept as <br>, empty shown as such. */
function tableCell(value: string): string {
    if (value === "") {
        return "_(empty)_";
    }
    return escapeMarkdown(value).replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

function escapeMarkdown(value: string): string {
    return value.replace(/[\\`*_{}[\]<>#]/g, "\\$&");
}
