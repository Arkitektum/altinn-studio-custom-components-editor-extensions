import type { JsonNode, JsonString } from "./jsonTree.ts";
import { copiedMessage, missingMessage, untranslatedMessage } from "./presentation.ts";
import { findMissingReferences, findReferences } from "./textReferences.ts";
import type { AppTexts } from "./appTexts.ts";

/**
 * What VS Code and the language server mark in a layout:
 * - a warning on each id in `resourceBindings` that neither the app nor the package has, since the components package
 *   then shows nothing or the id itself
 * - a hint on each known id, wherever it is used, that has no text in one or more of the app's languages, in the app or
 *   the package. An empty text counts as a text.
 * - a hint on each known id whose app text is exactly the package's in one or more languages, since the app's copy can
 *   be removed and the package's text used instead
 */
export interface LayoutDiagnostic {
    node: JsonString;
    severity: "warning" | "hint";
    message: string;
}

/** The layout's warnings and hints, in document order. */
export function layoutDiagnostics(root: JsonNode | undefined, texts: AppTexts): LayoutDiagnostic[] {
    const warnings: LayoutDiagnostic[] = findMissingReferences(root, (id) => texts.get(id) !== undefined).map((reference) => ({
        node: reference.node,
        severity: "warning",
        message: missingMessage(reference.node.value)
    }));
    const hints: LayoutDiagnostic[] = findReferences(root).flatMap((reference) => {
        const info = texts.get(reference.node.value);
        if (!info) {
            return [];
        }
        const id = reference.node.value;
        const missing = texts.languages.filter((language) => !info.values.some((value) => value.language === language));
        // Only an app text has a packageValue, the package's text for the same id and language.
        const copied = info.values.filter((value) => value.packageValue === value.value).map((value) => value.language);
        return [
            ...(missing.length > 0 ? [{ node: reference.node, severity: "hint" as const, message: untranslatedMessage(id, missing) }] : []),
            ...(copied.length > 0 ? [{ node: reference.node, severity: "hint" as const, message: copiedMessage(id, copied) }] : [])
        ];
    });
    return [...warnings, ...hints].sort((a, b) => a.node.offset - b.node.offset);
}
