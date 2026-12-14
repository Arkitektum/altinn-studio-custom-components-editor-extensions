import * as vscode from "vscode";

import type { JsonNode, JsonString } from "./jsonTree.ts";
import { TEXT_ID_PATTERN, findReferenceAt, findReferences, findStringAt } from "./textReferences.ts";
import { describeSource, hoverMarkdown, languageName, missingMessage, shortText } from "./presentation.ts";
import { findIdOffset, previewValue } from "./appTexts.ts";
import type { AppTexts } from "./appTexts.ts";
import { TextStore } from "./textStore.ts";
import { parseJsonTree } from "./jsonTree.ts";

/** Layout pages, in apps with layout sets (`App/ui/<set>/layouts`) and without (`App/ui/layouts`). */
const LAYOUT_SELECTOR: vscode.DocumentSelector = { language: "json", scheme: "file", pattern: "**/App/ui/**/layouts/*.json" };

/** The files whose changes change what the layouts show. node_modules is left to the per-request check, since VS Code does not watch it. */
const TEXT_FILE_GLOBS = ["**/App/config/texts/resource.*.json", "**/App/wwwroot/altinn-studio-custom-components/resource.*.json"];

const CONFIGURATION = "altinnCustomComponents";
const DIAGNOSTIC_DELAY_MS = 300;
/** How much of each text a completion row shows. The selected item's details show all of it. */
const COMPLETION_TEXT_LENGTH = 60;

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

    const refreshDiagnostics = (document: vscode.TextDocument): void => {
        if (!vscode.languages.match(LAYOUT_SELECTOR, document)) {
            return;
        }
        const texts = textsFor(document);
        if (!texts || !config().get("diagnostics.enabled", true)) {
            diagnostics.delete(document.uri);
            return;
        }
        const found = findReferences(trees.get(document))
            .filter(
                (reference) => reference.kind === "resourceBindings" && TEXT_ID_PATTERN.test(reference.node.value) && !texts.get(reference.node.value)
            )
            .map((reference) => {
                const diagnostic = new vscode.Diagnostic(
                    rangeOf(document, reference.node),
                    missingMessage(reference.node.value),
                    vscode.DiagnosticSeverity.Warning
                );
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
                    const texts = textsFor(document);
                    const reference = findReferenceAt(trees.get(document), document.offsetAt(position));
                    if (!texts || !reference) {
                        return undefined;
                    }
                    const range = contentRange(document, reference.node);
                    const language = config().get("previewLanguage", "nb");
                    return texts.ids.map((id) => {
                        const info = texts.get(id);
                        const value = info ? previewValue(info, language) : undefined;
                        // The text leads the row and the id sits beside it, since ids are long and alike. Choosing a row still
                        // inserts the id, rows keep the ids' order so related ids stay together, and typing either the id or
                        // words from the text finds the row.
                        const text = value ? shortText(value.value, COMPLETION_TEXT_LENGTH) || "(empty)" : id;
                        const item = new vscode.CompletionItem({ label: text, description: id }, vscode.CompletionItemKind.Text);
                        item.insertText = id;
                        item.filterText = value ? `${id} ${value.value}` : id;
                        item.sortText = id;
                        item.range = range;
                        item.detail = value ? `${languageName(value.language)}: ${describeSource(value, texts.packageVersion)}` : undefined;
                        item.documentation = info ? markdown(hoverMarkdown(info, texts.packageVersion)) : undefined;
                        return item;
                    });
                }
            },
            '"',
            "."
        ),

        vscode.languages.registerHoverProvider(LAYOUT_SELECTOR, {
            provideHover(document, position) {
                const texts = textsFor(document);
                const tree = trees.get(document);
                const offset = document.offsetAt(position);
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
                return findReferences(trees.get(document)).flatMap((reference) => {
                    const end = reference.node.offset + reference.node.length;
                    const info = end >= visible.start && reference.node.offset <= visible.end ? texts.get(reference.node.value) : undefined;
                    const value = info ? previewValue(info, language) : undefined;
                    if (!info || !value) {
                        return [];
                    }
                    const hint = new vscode.InlayHint(document.positionAt(end), shortText(value.value, maxLength) || "(empty)");
                    hint.paddingLeft = true;
                    hint.tooltip = markdown(
                        `${hoverMarkdown(info, texts.packageVersion)}\n\nShown: ${value.language}, ${describeSource(value, texts.packageVersion).toLowerCase()}`
                    );
                    return [hint];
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
                const language = config().get("previewLanguage", "nb");
                const ordered = [...info.values].sort((a, b) => Number(b.language === language) - Number(a.language === language));
                return ordered.flatMap((value) => {
                    const path = found.texts.fileFor(value.source, value.language);
                    const text = path ? store.readText(path) : undefined;
                    const offset = text !== undefined ? findIdOffset(text, node.value) : undefined;
                    return path && text !== undefined && offset !== undefined
                        ? [new vscode.Location(vscode.Uri.file(path), positionIn(text, offset))]
                        : [];
                });
            }
        }),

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
