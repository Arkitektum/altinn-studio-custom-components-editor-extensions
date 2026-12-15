import * as vscode from "vscode";

import type { JsonNode, JsonString } from "./jsonTree.ts";
import { TEXT_ID_PATTERN, findReferenceAt, findReferences, findStringAt } from "./textReferences.ts";
import { TextStore, findResourceFile } from "./textStore.ts";
import {
    bindingEntries,
    bindingKeyHover,
    bindingKeyMarkdown,
    completionEntry,
    copiedEntryMessage,
    hoverMarkdown,
    inlinePreviews,
    missingMessage,
    removeAllCopiesTitle,
    removeCopyTitle
} from "./presentation.ts";
import { bindingKeyInfo, findBindingKeyAt } from "./bindingKeys.ts";
import { findCopiedEntries, removalEdits } from "./resourceCopies.ts";
import { planRename, renameRefusal } from "./rename.ts";
import type { AppTexts } from "./appTexts.ts";
import type { CopiedEntry } from "./resourceCopies.ts";
import { definitionTargets } from "./appTexts.ts";
import { findDataBindingAt } from "./dataModels.ts";
import { layoutDiagnostics } from "./layoutDiagnostics.ts";
import { parseJsonTree } from "./jsonTree.ts";

/** Layout pages, in apps with layout sets (`App/ui/<set>/layouts`) and without (`App/ui/layouts`). */
const LAYOUT_SELECTOR: vscode.DocumentSelector = { language: "json", scheme: "file", pattern: "**/App/ui/**/layouts/*.json" };

/** The app's own resource files, where entries that copy the package's texts are pointed out and can be removed. */
const RESOURCE_SELECTOR: vscode.DocumentSelector = { language: "json", scheme: "file", pattern: "**/App/config/texts/resource.*.json" };

/** The files whose changes change what the layouts show. node_modules is left to the per-request check, since VS Code does not watch it. */
const TEXT_FILE_GLOBS = ["**/App/config/texts/resource.*.json", "**/App/wwwroot/altinn-studio-custom-components/resource.*.json"];

const CONFIGURATION = "altinnCustomComponents";
const DIAGNOSTIC_DELAY_MS = 300;
/** How much of each text a completion row shows. The selected item's details show all of it. */

export function activate(context: vscode.ExtensionContext): void {
    const store = new TextStore({
        openDocument: (path) => {
            const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.scheme === "file" && candidate.uri.fsPath === path);
            return document ? { text: document.getText(), version: document.version } : undefined;
        }
    });
    const trees = new TreeCache();
    const inlayHintsChanged: vscode.EventEmitter<void> = new vscode.EventEmitter();
    const diagnostics = vscode.languages.createDiagnosticCollection("altinn-custom-components");
    const pending: Map<string, ReturnType<typeof setTimeout>> = new Map();

    const textsFor = (document: vscode.TextDocument): AppTexts | undefined => store.forLayout(document.uri.fsPath)?.texts;
    const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration(CONFIGURATION);

    /** The copied entries of an app resource file, or undefined for any other document. */
    const copiesIn = (document: vscode.TextDocument): CopiedEntry[] | undefined => {
        const file = vscode.languages.match(RESOURCE_SELECTOR, document) ? findResourceFile(document.uri.fsPath) : undefined;
        return file ? findCopiedEntries(document.getText(), file.language, store.forApp(file.appFolder).texts) : undefined;
    };

    const refreshDiagnostics = (document: vscode.TextDocument): void => {
        const copies = copiesIn(document);
        if (copies) {
            if (!config().get("diagnostics.enabled", true)) {
                diagnostics.delete(document.uri);
                return;
            }
            const language = findResourceFile(document.uri.fsPath)?.language ?? "";
            diagnostics.set(
                document.uri,
                copies.map((copy) => {
                    const diagnostic = new vscode.Diagnostic(
                        rangeOf(document, copy.idNode),
                        copiedEntryMessage(copy.id, language),
                        vscode.DiagnosticSeverity.Hint
                    );
                    diagnostic.source = "Altinn Custom Components";
                    return diagnostic;
                })
            );
            return;
        }
        if (!vscode.languages.match(LAYOUT_SELECTOR, document)) {
            return;
        }
        const texts = textsFor(document);
        if (!texts || !config().get("diagnostics.enabled", true)) {
            diagnostics.delete(document.uri);
            return;
        }
        const found = layoutDiagnostics(trees.get(document), texts).map((problem) => {
            const severity = problem.severity === "warning" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Hint;
            const diagnostic = new vscode.Diagnostic(rangeOf(document, problem.node), problem.message, severity);
            diagnostic.source = "Altinn Custom Components";
            return diagnostic;
        });
        diagnostics.set(document.uri, found);
    };

    const scheduleDiagnostics = (document: vscode.TextDocument): void => {
        const key = document.uri.toString();
        clearTimeout(pending.get(key));
        pending.set(
            key,
            setTimeout(() => {
                pending.delete(key);
                refreshDiagnostics(document);
            }, DIAGNOSTIC_DELAY_MS)
        );
    };

    /** Everything shown for the open layouts depends on the texts, so a text change redraws all of it. */
    const textsChanged = (): void => {
        inlayHintsChanged.fire();
        vscode.workspace.textDocuments.forEach(scheduleDiagnostics);
    };

    const watchers = TEXT_FILE_GLOBS.map((glob) => {
        const watcher = vscode.workspace.createFileSystemWatcher(glob);
        watcher.onDidChange(textsChanged);
        watcher.onDidCreate(textsChanged);
        watcher.onDidDelete(textsChanged);
        return watcher;
    });

    context.subscriptions.push(
        diagnostics,
        inlayHintsChanged,
        ...watchers,

        vscode.languages.registerCompletionItemProvider(
            LAYOUT_SELECTOR,
            {
                provideCompletionItems(document, position) {
                    const binding = findDataBindingAt(trees.get(document), document.offsetAt(position));
                    if (binding) {
                        const path = document.uri.fsPath;
                        const range = contentRange(document, binding.node);
                        return bindingEntries(binding, store.modelFor(path, binding.dataType), store.modelDataTypes(path)).map((entry) => {
                            const item = new vscode.CompletionItem(
                                { label: entry.label, description: entry.description },
                                vscode.CompletionItemKind.Field
                            );
                            item.sortText = entry.sortText;
                            item.range = range;
                            return item;
                        });
                    }
                    const texts = textsFor(document);
                    const reference = findReferenceAt(trees.get(document), document.offsetAt(position));
                    if (!texts || !reference) {
                        return undefined;
                    }
                    const range = contentRange(document, reference.node);
                    const language = config().get("previewLanguage", "nb");
                    return texts.ids.map((id) => {
                        // The text leads the row and the id sits beside it. Choosing a row still inserts the id, and rows keep
                        // the ids' order so related ids stay together.
                        const entry = completionEntry(texts, id, language);
                        const item = new vscode.CompletionItem({ label: entry.text, description: id }, vscode.CompletionItemKind.Text);
                        item.insertText = id;
                        item.filterText = entry.filterText;
                        item.sortText = id;
                        item.range = range;
                        item.detail = entry.detail;
                        item.documentation = entry.info ? markdown(hoverMarkdown(entry.info, texts.packageVersion)) : undefined;
                        return item;
                    });
                }
            },
            '"',
            "."
        ),

        vscode.languages.registerHoverProvider(LAYOUT_SELECTOR, {
            provideHover(document, position) {
                const found = store.forLayout(document.uri.fsPath);
                const texts = found?.texts;
                const tree = trees.get(document);
                const offset = document.offsetAt(position);
                const key = texts ? findBindingKeyAt(tree, offset) : undefined;
                const keyInfo = key ? bindingKeyInfo(found?.bindingDefaults, key) : undefined;
                if (texts && key && keyInfo) {
                    const hover = bindingKeyHover(key, keyInfo, texts, config().get("previewLanguage", "nb"));
                    return new vscode.Hover(markdown(bindingKeyMarkdown(hover, texts.packageVersion)), rangeOf(document, key.node));
                }
                const node = findStringAt(tree, offset);
                if (!texts || !node) {
                    return undefined;
                }
                const info = texts.get(node.value);
                if (info) {
                    return new vscode.Hover(markdown(hoverMarkdown(info, texts.packageVersion)), rangeOf(document, node));
                }
                const reference = findReferenceAt(tree, offset);
                if (reference?.kind === "resourceBindings" && TEXT_ID_PATTERN.test(node.value)) {
                    return new vscode.Hover(missingMessage(node.value), rangeOf(document, node));
                }
                return undefined;
            }
        }),

        vscode.languages.registerInlayHintsProvider(LAYOUT_SELECTOR, {
            onDidChangeInlayHints: inlayHintsChanged.event,
            provideInlayHints(document, range) {
                const settings = config();
                const texts = textsFor(document);
                if (!texts || !settings.get("inlinePreview.enabled", true)) {
                    return [];
                }
                const language = settings.get("previewLanguage", "nb");
                const maxLength = Math.max(10, settings.get("inlinePreview.maxLength", 40));
                const visible = { start: document.offsetAt(range.start), end: document.offsetAt(range.end) };
                return inlinePreviews(findReferences(trees.get(document)), texts, language, maxLength, visible).map((preview) => {
                    const hint = new vscode.InlayHint(document.positionAt(preview.offset), preview.label);
                    hint.paddingLeft = true;
                    hint.tooltip = markdown(preview.tooltip);
                    return hint;
                });
            }
        }),

        vscode.languages.registerDefinitionProvider(LAYOUT_SELECTOR, {
            provideDefinition(document, position) {
                const found = store.forLayout(document.uri.fsPath);
                const node = findStringAt(trees.get(document), document.offsetAt(position));
                const info = node ? found?.texts.get(node.value) : undefined;
                if (!found || !node || !info) {
                    return undefined;
                }
                return definitionTargets(found.texts, info, config().get("previewLanguage", "nb"), (path) => store.readText(path)).map(
                    (target) => new vscode.Location(vscode.Uri.file(target.path), positionIn(target.text, target.offset))
                );
            }
        }),

        vscode.languages.registerRenameProvider(LAYOUT_SELECTOR, {
            prepareRename(document, position) {
                const reference = findReferenceAt(trees.get(document), document.offsetAt(position));
                const texts = textsFor(document);
                if (!reference || !texts || !reference.node.closed) {
                    throw new Error("Only a text id can be renamed here.");
                }
                const refusal = renameRefusal(texts, reference.node.value);
                if (refusal) {
                    throw new Error(refusal);
                }
                return { range: contentRange(document, reference.node), placeholder: reference.node.value };
            },
            provideRenameEdits(document, position, newName) {
                const reference = findReferenceAt(trees.get(document), document.offsetAt(position));
                const texts = textsFor(document);
                if (!reference || !texts) {
                    return undefined;
                }
                const path = document.uri.fsPath;
                const plan = planRename(texts, store.appLayouts(path), (file) => store.readText(file), reference.node.value, newName);
                if ("refusal" in plan) {
                    throw new Error(plan.refusal);
                }
                const edit = new vscode.WorkspaceEdit();
                for (const file of plan.files) {
                    for (const change of file.edits) {
                        const range = new vscode.Range(positionIn(file.text, change.offset), positionIn(file.text, change.offset + change.length));
                        edit.replace(vscode.Uri.file(file.path), range, change.newText);
                    }
                }
                return edit;
            }
        }),

        vscode.languages.registerCodeActionsProvider(
            RESOURCE_SELECTOR,
            {
                provideCodeActions(document, range) {
                    const copies = copiesIn(document) ?? [];
                    const start = document.offsetAt(range.start);
                    const end = document.offsetAt(range.end);
                    const here = copies.filter((copy) => copy.idNode.offset <= end && copy.idNode.offset + copy.idNode.length >= start);
                    const text = document.getText();
                    const action = (title: string, indexes: number[], preferred: boolean): vscode.CodeAction => {
                        const fix = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
                        fix.edit = new vscode.WorkspaceEdit();
                        for (const removal of removalEdits(text, indexes)) {
                            fix.edit.replace(
                                document.uri,
                                new vscode.Range(positionIn(text, removal.offset), positionIn(text, removal.offset + removal.length)),
                                ""
                            );
                        }
                        fix.isPreferred = preferred;
                        return fix;
                    };
                    return [
                        ...here.map((copy) => action(removeCopyTitle(copy.id), [copy.index], true)),
                        ...(here.length > 0 && copies.length > 1
                            ? [
                                  action(
                                      removeAllCopiesTitle(copies.length),
                                      copies.map((copy) => copy.index),
                                      false
                                  )
                              ]
                            : [])
                    ];
                }
            },
            { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
        ),

        vscode.workspace.onDidOpenTextDocument(scheduleDiagnostics),
        vscode.workspace.onDidChangeTextDocument((event) => {
            trees.forget(event.document);
            if (isTextFile(event.document)) {
                textsChanged();
            } else {
                scheduleDiagnostics(event.document);
            }
        }),
        vscode.workspace.onDidCloseTextDocument((document) => {
            trees.forget(document);
            diagnostics.delete(document.uri);
            if (isTextFile(document)) {
                textsChanged();
            }
        }),
        vscode.workspace.onDidChangeConfiguration((event) => {
            if (event.affectsConfiguration(CONFIGURATION)) {
                textsChanged();
            }
        }),
        { dispose: () => pending.forEach((timer) => clearTimeout(timer)) }
    );

    vscode.workspace.textDocuments.forEach(scheduleDiagnostics);
}

export function deactivate(): void {}

/** Parses each layout once per version, since every provider asks for the same tree. */
class TreeCache {
    private readonly trees: Map<string, { version: number; tree: JsonNode | undefined }> = new Map();

    get(document: vscode.TextDocument): JsonNode | undefined {
        const key = document.uri.toString();
        const cached = this.trees.get(key);
        if (cached?.version === document.version) {
            return cached.tree;
        }
        const tree = parseJsonTree(document.getText());
        this.trees.set(key, { version: document.version, tree });
        return tree;
    }

    forget(document: vscode.TextDocument): void {
        this.trees.delete(document.uri.toString());
    }
}

function isTextFile(document: vscode.TextDocument): boolean {
    return document.uri.scheme === "file" && TEXT_FILE_GLOBS.some((glob) => vscode.languages.match({ pattern: glob }, document) > 0);
}

/** The whole string, quotes included. */
function rangeOf(document: vscode.TextDocument, node: JsonString): vscode.Range {
    return new vscode.Range(document.positionAt(node.offset), document.positionAt(node.offset + node.length));
}

/** The text between the quotes, which a completion replaces. */
function contentRange(document: vscode.TextDocument, node: JsonString): vscode.Range {
    const end = node.closed ? node.offset + node.length - 1 : node.offset + node.length;
    return new vscode.Range(document.positionAt(node.offset + 1), document.positionAt(end));
}

function positionIn(text: string, offset: number): vscode.Position {
    const before = text.slice(0, offset);
    const line = before.split("\n").length - 1;
    return new vscode.Position(line, offset - (before.lastIndexOf("\n") + 1));
}

function markdown(text: string): vscode.MarkdownString {
    const result = new vscode.MarkdownString(text);
    result.supportHtml = true;
    return result;
}
