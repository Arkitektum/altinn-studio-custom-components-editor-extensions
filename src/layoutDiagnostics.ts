import type { JsonNode, JsonString } from "./jsonTree.ts";
import { copiedMessage, duplicateMessage, missingMessage, unknownPathMessage, untranslatedMessage } from "./presentation.ts";
import { findDataBindings, isUnknownPath } from "./dataModels.ts";
import { findMissingReferences, findReferences } from "./textReferences.ts";
import type { AppTexts } from "./appTexts.ts";
import type { ModelPath } from "./dataModels.ts";
import type { PackageDuplicate } from "./packageDuplicates.ts";

/**
 * What VS Code and the language server mark in a layout:
 * - a warning on each id in `resourceBindings` that neither the app nor the package has, since the components package
 *   then shows nothing or the id itself
 * - a hint on each known id, wherever it is used, that has no text in one or more of the app's languages, in the app or
 *   the package. An empty text counts as a text.
 * - a hint on each known id whose app text is exactly the package's in one or more languages, since the app's copy can
 *   be removed and the package's text used instead
 * - a hint on each id only the app has whose texts the package has under an id of its own, from `duplicates`
 * - a warning on each `dataModelBindings` path the data model does not have, when the model is found
 */
export interface LayoutDiagnostic {
    node: JsonString;
    severity: "warning" | "hint";
    message: string;
}

/** The data model a binding reads: the layout's own, or the one an object binding names. Undefined when it is not found. */
export type ModelLookup = (dataType: string | undefined) => { dataType: string; paths: ModelPath[] } | undefined;

/** The layout's warnings and hints, in document order. Without `models`, bindings are not checked. */
export function layoutDiagnostics(
    root: JsonNode | undefined,
    texts: AppTexts,
    models?: ModelLookup,
    duplicates?: Map<string, PackageDuplicate>
): LayoutDiagnostic[] {
    const missing: LayoutDiagnostic[] = findMissingReferences(root, (id) => texts.get(id) !== undefined).map((reference) => ({
        node: reference.node,
        severity: "warning",
        message: missingMessage(reference.node.value)
    }));
    const unknownPaths: LayoutDiagnostic[] = (models ? findDataBindings(root) : []).flatMap((binding) => {
        // A path being typed is not judged until its string is closed.
        const model = binding.kind === "field" && binding.node.closed ? models?.(binding.dataType) : undefined;
        return model && isUnknownPath(binding.node.value, model.paths)
            ? [{ node: binding.node, severity: "warning" as const, message: unknownPathMessage(binding.node.value, model.dataType) }]
            : [];
    });
    const warnings = [...missing, ...unknownPaths];
    const hints: LayoutDiagnostic[] = findReferences(root).flatMap((reference) => {
        const info = texts.get(reference.node.value);
        if (!info) {
            return [];
        }
        const id = reference.node.value;
        const missing = texts.languages.filter((language) => !info.values.some((value) => value.language === language));
        // Only an app text has a packageValue, the package's text for the same id and language.
        const copied = info.values.filter((value) => value.packageValue === value.value).map((value) => value.language);
        const duplicate = duplicates?.get(id);
        return [
            ...(missing.length > 0 ? [{ node: reference.node, severity: "hint" as const, message: untranslatedMessage(id, missing) }] : []),
            ...(copied.length > 0 ? [{ node: reference.node, severity: "hint" as const, message: copiedMessage(id, copied) }] : []),
            ...(duplicate
                ? [
                      {
                          node: reference.node,
                          severity: "hint" as const,
                          message: duplicateMessage(id, duplicate.packageIds, duplicate.namedOutsideLayouts)
                      }
                  ]
                : [])
        ];
    });
    return [...warnings, ...hints].sort((a, b) => a.node.offset - b.node.offset);
}
