import type { TextInfo, TextValue } from "./appTexts.ts";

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

/** The hover for a known id: every language's value with where it comes from, as Markdown. */
export function hoverMarkdown(info: TextInfo, packageVersion: string | undefined): string {
    const rows = info.values.map((value) => {
        const replaced =
            value.source === "app" && value.packageValue !== undefined && value.packageValue !== value.value
                ? `<br>Package: ${tableCell(value.packageValue)}`
                : "";
        return `| ${languageName(value.language)} | ${tableCell(value.value)}${replaced} | ${describeSource(value, packageVersion)} |`;
    });
    return [`**${escapeMarkdown(info.id)}**`, "", "| Language | Text | Source |", "| --- | --- | --- |", ...rows].join("\n");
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
