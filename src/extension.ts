import * as vscode from "vscode";
import { dirname, join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import type { JsonNode, JsonString } from "./jsonTree.ts";
import { LatestPackageVersion, fetchLatestPackageVersion, packageVersionHint } from "./packageVersion.ts";
import type { Release, UpdateHost } from "./updateCheck.ts";
import { TEXT_ID_PATTERN, findReferenceAt, findReferences, findStringAt } from "./textReferences.ts";
import { TextStore, findAppFolder, findPackageFolder, findResourceFile } from "./textStore.ts";
import {
    bindingEntries,
    bindingKeyHover,
    bindingKeyMarkdown,
    completionEntry,
    componentMarkdown,
    copiedEntryMessage,
    duplicateMessage,
    entryHoverMarkdown,
    hoverMarkdown,
    inlinePreviews,
    missingMessage,
    nearMatchMessage,
    packageVersionMessage,
    removeAllCopiesTitle,
    removeCopyTitle,
    unusedEntryMessage,
    usePackageIdTitle
} from "./presentation.ts";
import { bindingKeyInfo, findBindingKeyAt } from "./bindingKeys.ts";
import { checkForUpdate, fetchLatestRelease, vsixAssetName } from "./updateCheck.ts";
import { componentHover, findTagNameAt } from "./componentHover.ts";
import { duplicateEntryIds, findPackageDuplicates, fixedIds, planUsePackageId } from "./packageDuplicates.ts";
import { entryUsage, referenceIdInLayout, referenceIdInResourceFile, referenceLocations } from "./textUsages.ts";
import { findCopiedEntries, removalEdits } from "./resourceCopies.ts";
import { findTextUses, findUnusedEntries } from "./unusedTexts.ts";
import { planRename, renameRefusal } from "./rename.ts";
import type { AppTexts } from "./appTexts.ts";
import type { CopiedEntry } from "./resourceCopies.ts";
import type { FileEdits } from "./rename.ts";
import type { PackageDuplicate } from "./packageDuplicates.ts";
import { definitionTargets } from "./appTexts.ts";
import { findDataBindingAt } from "./dataModels.ts";
import { findNearMatches } from "./nearMatches.ts";
import { layoutDiagnostics } from "./layoutDiagnostics.ts";
import { parseJsonTree } from "./jsonTree.ts";

/** Layout pages, in apps with layout sets (`App/ui/<set>/layouts`) and without (`App/ui/layouts`). */
const LAYOUT_SELECTOR: vscode.DocumentFilter = { language: "json", scheme: "file", pattern: "**/App/ui/**/layouts/*.json" };

/** The app's own resource files, where entries that copy the package's texts are pointed out and can be removed. */
const RESOURCE_SELECTOR: vscode.DocumentFilter = { language: "json", scheme: "file", pattern: "**/App/config/texts/resource.*.json" };

/** An app's package.json, where an outdated components package is pointed out. */
const PACKAGE_SELECTOR: vscode.DocumentFilter = { language: "json", scheme: "file", pattern: "**/App/package.json" };

/** The files whose changes change what the layouts show. node_modules is left to the per-request check, since VS Code does not watch it. */
const TEXT_FILE_GLOBS = ["**/App/config/texts/resource.*.json", "**/App/wwwroot/altinn-studio-custom-components/resource.*.json"];
/** The files that decide which data model a layout's bindings read, and the models themselves. */
const MODEL_FILE_GLOBS = ["**/App/models/*.schema.json", "**/App/ui/layout-sets.json", "**/App/config/applicationmetadata.json"];
/** The app's files that can name a text id, and the package's rules, which decide which of the app's texts are in use. */
const USE_FILE_GLOBS = [
    "**/App/ui/**/*.json",
    "**/App/options/*.json",
    "**/App/config/process/process.bpmn",
    "**/App/node_modules/@arkitektum/altinn-studio-custom-components/dist/textUsageRules.json",
    "**/App/wwwroot/altinn-studio-custom-components/textUsageRules.json"
];

const CONFIGURATION = "altinnCustomComponents";
const DIAGNOSTIC_DELAY_MS = 300;
/** How long after startup the update check waits, so it does not compete with opening the workspace. */
const UPDATE_CHECK_DELAY_MS = 10_000;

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

    /** The app's ids whose texts the package has under ids of its own, judged by the package's rules when it has them. */
    const duplicatesIn = (appFolder: string): Map<string, PackageDuplicate> => {
        const app = store.forApp(appFolder);
        return findPackageDuplicates(app.texts, app.usageRules, app.usageRules ? store.textUseSources(appFolder) : undefined);
    };

    /** Once npm answers, the open package.json files are drawn again with what it said. */
    const latestVersion = new LatestPackageVersion(
        () => fetchLatestPackageVersion(),
        () => vscode.workspace.textDocuments.filter((document) => vscode.languages.match(PACKAGE_SELECTOR, document)).forEach(scheduleDiagnostics)
    );

    const refreshDiagnostics = (document: vscode.TextDocument): void => {
        if (vscode.languages.match(PACKAGE_SELECTOR, document)) {
            if (!config().get("diagnostics.enabled", true) || !config().get("packageVersionCheck.enabled", true)) {
                diagnostics.delete(document.uri);
                return;
            }
            const appFolder = dirname(document.uri.fsPath);
            const hint = packageVersionHint(trees.get(document), findPackageFolder(appFolder)?.version, latestVersion.get());
            if (!hint) {
                diagnostics.delete(document.uri);
                return;
            }
            const diagnostic = new vscode.Diagnostic(
                rangeOf(document, hint.node),
                packageVersionMessage(hint.current, hint.latest),
                vscode.DiagnosticSeverity.Hint
            );
            diagnostic.source = "Altinn Custom Components";
            diagnostics.set(document.uri, [diagnostic]);
            return;
        }
        const copies = copiesIn(document);
        if (copies) {
            if (!config().get("diagnostics.enabled", true)) {
                diagnostics.delete(document.uri);
                return;
            }
            const file = findResourceFile(document.uri.fsPath);
            const language = file?.language ?? "";
            const app = file ? store.forApp(file.appFolder) : undefined;
            const unused =
                file && app?.usageRules
                    ? findUnusedEntries(document.getText(), app.texts, app.usageRules, findTextUses(store.textUseSources(file.appFolder)))
                    : [];
            const hint = (node: JsonString, message: string): vscode.Diagnostic => {
                const diagnostic = new vscode.Diagnostic(rangeOf(document, node), message, vscode.DiagnosticSeverity.Hint);
                diagnostic.source = "Altinn Custom Components";
                return diagnostic;
            };
            const duplicates = file ? duplicatesIn(file.appFolder) : new Map<string, PackageDuplicate>();
            const fixed = file && app?.usageRules ? fixedIds(app.usageRules, store.textUseSources(file.appFolder)) : undefined;
            const near = app ? findNearMatches(document.getText(), language, app.texts, duplicates, fixed) : [];
            diagnostics.set(document.uri, [
                ...copies.map((copy) => hint(copy.idNode, copiedEntryMessage(copy.id, language))),
                ...duplicateEntryIds(document.getText(), duplicates).map((idNode) => {
                    const duplicate = duplicates.get(idNode.value)!;
                    return hint(idNode, duplicateMessage(idNode.value, duplicate.packageIds, duplicate.namedOutsideLayouts));
                }),
                ...near.map((match) => hint(match.idNode, nearMatchMessage(match.idNode.value, language, match.matches))),
                ...unused.map((idNode) => {
                    const diagnostic = hint(idNode, unusedEntryMessage(idNode.value));
                    // Shown faded, as editors show code nothing uses.
                    diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
                    return diagnostic;
                })
            ]);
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
        const appFolder = findAppFolder(document.uri.fsPath);
        const duplicates = appFolder ? duplicatesIn(appFolder) : undefined;
        const models = (dataType: string | undefined) => store.modelFor(document.uri.fsPath, dataType);
        const found = layoutDiagnostics(trees.get(document), texts, models, duplicates).map((problem) => {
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

    /** Which entries of the open resource files are in use depends on the app's other files, so a change there redraws them. */
    const usesChanged = (): void => {
        vscode.workspace.textDocuments.filter((document) => vscode.languages.match(RESOURCE_SELECTOR, document)).forEach(scheduleDiagnostics);
    };

    /** Everything shown for the open layouts depends on the texts, so a text change redraws all of it. */
    const textsChanged = (): void => {
        inlayHintsChanged.fire();
        vscode.workspace.textDocuments.forEach(scheduleDiagnostics);
    };

    const watch = (glob: string, changed: () => void): vscode.FileSystemWatcher => {
        const watcher = vscode.workspace.createFileSystemWatcher(glob);
        watcher.onDidChange(changed);
        watcher.onDidCreate(changed);
        watcher.onDidDelete(changed);
        return watcher;
    };
    /** The open layouts' bindings are checked against the data models, so a change to one redraws them. */
    const modelsChanged = (): void => {
        vscode.workspace.textDocuments.filter((document) => vscode.languages.match(LAYOUT_SELECTOR, document)).forEach(scheduleDiagnostics);
    };
    const watchers = [
        ...TEXT_FILE_GLOBS.map((glob) => watch(glob, textsChanged)),
        ...USE_FILE_GLOBS.map((glob) => watch(glob, usesChanged)),
        ...MODEL_FILE_GLOBS.map((glob) => watch(glob, modelsChanged))
    ];

    /**
     * The quick fixes that switch an app-only id in the range to a package id with the same texts, one per package id:
     * every layout of the app is changed and the id's entry removed from each of the app's resource files.
     */
    const usePackageIdProvider: vscode.CodeActionProvider = {
        provideCodeActions(document, range) {
            const path = document.uri.fsPath;
            const resourceFile = vscode.languages.match(RESOURCE_SELECTOR, document) ? findResourceFile(path) : undefined;
            const appFolder = resourceFile?.appFolder ?? findAppFolder(path);
            if (!appFolder) {
                return [];
            }
            const duplicates = duplicatesIn(appFolder);
            const nodes = resourceFile
                ? duplicateEntryIds(document.getText(), duplicates)
                : findReferences(trees.get(document))
                      .map((reference) => reference.node)
                      .filter((node) => node.closed && duplicates.has(node.value));
            const start = document.offsetAt(range.start);
            const end = document.offsetAt(range.end);
            const ids = [...new Set(nodes.filter((node) => node.offset <= end && node.offset + node.length >= start).map((node) => node.value))];
            const texts = store.forApp(appFolder).texts;
            const layouts = store.layoutsOfApp(appFolder, resourceFile ? undefined : path);
            return ids.flatMap((id) => {
                const duplicate = duplicates.get(id)!;
                return duplicate.replaceable
                    ? duplicate.packageIds.map((packageId, index) => {
                          const fix = new vscode.CodeAction(usePackageIdTitle(id, packageId), vscode.CodeActionKind.QuickFix);
                          fix.edit = workspaceEdit(planUsePackageId(texts, layouts, (file) => store.readText(file), id, packageId));
                          fix.isPreferred = index === 0 && duplicate.packageIds.length === 1;
                          return fix;
                      })
                    : [];
            });
        }
    };

    const referenceProvider: vscode.ReferenceProvider = {
        provideReferences(document, position, context) {
            const path = document.uri.fsPath;
            const offset = document.offsetAt(position);
            const file = vscode.languages.match(RESOURCE_SELECTOR, document) ? findResourceFile(path) : undefined;
            let found: { id: string; texts: AppTexts; layouts: { path: string; text: string }[] } | undefined;
            if (file) {
                const id = referenceIdInResourceFile(document.getText(), offset);
                found = id ? { id, texts: store.forApp(file.appFolder).texts, layouts: store.layoutsOfApp(file.appFolder) } : undefined;
            } else {
                const texts = textsFor(document);
                const id = texts ? referenceIdInLayout(trees.get(document), offset, texts) : undefined;
                found = texts && id ? { id, texts, layouts: store.appLayouts(path) } : undefined;
            }
            if (!found) {
                return undefined;
            }
            return referenceLocations(found.id, found.texts, found.layouts, {
                includeDeclaration: context.includeDeclaration,
                previewLanguage: config().get("previewLanguage", "nb"),
                readText: (file) => store.readText(file)
            }).map(
                (usage) =>
                    new vscode.Location(
                        vscode.Uri.file(usage.path),
                        new vscode.Range(positionIn(usage.text, usage.offset), positionIn(usage.text, usage.offset + usage.length))
                    )
            );
        }
    };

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
                const tagName = texts ? findTagNameAt(tree, offset) : undefined;
                const component = tagName ? componentHover(tagName.value, found?.bindingKeys, found?.bindingDefaults) : undefined;
                if (texts && tagName && component) {
                    return new vscode.Hover(
                        markdown(componentMarkdown(component, texts, config().get("previewLanguage", "nb"))),
                        rangeOf(document, tagName)
                    );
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

        // An entry's id in one of the app's resource files: what the id says in every language, and the layouts that name it.
        vscode.languages.registerHoverProvider(RESOURCE_SELECTOR, {
            provideHover(document, position) {
                const file = findResourceFile(document.uri.fsPath);
                if (!file) {
                    return undefined;
                }
                const texts = store.forApp(file.appFolder).texts;
                const usage = entryUsage(document.getText(), document.offsetAt(position), texts, store.layoutsOfApp(file.appFolder));
                return usage
                    ? new vscode.Hover(markdown(entryHoverMarkdown(usage.info, usage.layouts, texts.packageVersion)), rangeOf(document, usage.idNode))
                    : undefined;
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

        // Shift+F12 on an id in a layout, or on an entry's id in one of the app's resource files: the layouts that use it.
        vscode.languages.registerReferenceProvider(LAYOUT_SELECTOR, referenceProvider),
        vscode.languages.registerReferenceProvider(RESOURCE_SELECTOR, referenceProvider),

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
                const plan = planRename(
                    texts,
                    store.textUseSources(findAppFolder(path)!, path),
                    (file) => store.readText(file),
                    reference.node.value,
                    newName
                );
                if ("refusal" in plan) {
                    throw new Error(plan.refusal);
                }
                return workspaceEdit(plan.files);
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

        vscode.languages.registerCodeActionsProvider(RESOURCE_SELECTOR, usePackageIdProvider, {
            providedCodeActionKinds: [vscode.CodeActionKind.QuickFix]
        }),
        vscode.languages.registerCodeActionsProvider(LAYOUT_SELECTOR, usePackageIdProvider, {
            providedCodeActionKinds: [vscode.CodeActionKind.QuickFix]
        }),

        vscode.workspace.onDidOpenTextDocument(scheduleDiagnostics),
        vscode.workspace.onDidChangeTextDocument((event) => {
            trees.forget(event.document);
            if (isTextFile(event.document)) {
                textsChanged();
            } else {
                scheduleDiagnostics(event.document);
                if (isUseFile(event.document)) {
                    usesChanged();
                }
            }
        }),
        vscode.workspace.onDidCloseTextDocument((document) => {
            trees.forget(document);
            // One still waiting would put the closed file's problems back.
            clearTimeout(pending.get(document.uri.toString()));
            pending.delete(document.uri.toString());
            diagnostics.delete(document.uri);
            // Changes that were not saved are gone, so what the other files are judged by is the file on disk again.
            if (isTextFile(document)) {
                textsChanged();
            } else if (isUseFile(document)) {
                usesChanged();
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
    startUpdateChecks(context);
}

export function deactivate(): void {}

/**
 * An extension installed from a .vsix gets no updates from VS Code, so it looks for a newer GitHub release itself: once a
 * day at startup, and whenever the "Check for Updates" command runs. Not when it runs from source (development or tests).
 */
function startUpdateChecks(context: vscode.ExtensionContext): void {
    const currentVersion = String((context.extension?.packageJSON as { version?: unknown } | undefined)?.version ?? "");
    const host = updateHost(context);
    context.subscriptions.push(vscode.commands.registerCommand(`${CONFIGURATION}.checkForUpdates`, () => checkForUpdate(host, currentVersion, true)));
    if (context.extensionMode !== vscode.ExtensionMode.Production) {
        return;
    }
    const timer = setTimeout(() => {
        if (vscode.workspace.getConfiguration(CONFIGURATION).get("updateCheck.enabled", true)) {
            void checkForUpdate(host, currentVersion, false);
        }
    }, UPDATE_CHECK_DELAY_MS);
    context.subscriptions.push({ dispose: () => clearTimeout(timer) });
}

function updateHost(context: vscode.ExtensionContext): UpdateHost {
    return {
        now: () => Date.now(),
        getState: (key) => context.globalState.get(key),
        setState: (key, value) => context.globalState.update(key, value),
        latestRelease: () => fetchLatestRelease(),
        ask: (message, ...actions) => vscode.window.showInformationMessage(message, ...actions),
        install: (release) => installRelease(release),
        open: (url) => void vscode.env.openExternal(vscode.Uri.parse(url))
    };
}

/**
 * Downloads the release's .vsix into a temporary folder and installs it over this version, as "Install from VSIX..." would.
 * VS Code only installs a .vsix from a file: address. The extension's own storage can be a vscode-userdata: one, which
 * fails with "No Servers", so the file is written with Node to a plain path.
 */
async function installRelease(release: Release): Promise<void> {
    try {
        await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: `Installing Altinn Custom Components ${release.version}` },
            async () => {
                const response = await fetch(release.assetUrl, { signal: AbortSignal.timeout(60_000) });
                if (!response.ok) {
                    throw new Error(`the download answered ${response.status}`);
                }
                const folder = mkdtempSync(join(tmpdir(), "altinn-custom-components-"));
                try {
                    const path = join(folder, vsixAssetName(release.version));
                    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
                    await vscode.commands.executeCommand("workbench.extensions.installExtension", vscode.Uri.file(path));
                } finally {
                    rmSync(folder, { recursive: true, force: true });
                }
            }
        );
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const choice = await vscode.window.showErrorMessage(
            `Could not install Altinn Custom Components ${release.version}: ${message}`,
            "Open release"
        );
        if (choice) {
            void vscode.env.openExternal(vscode.Uri.parse(release.pageUrl));
        }
        return;
    }
    const reload = "Reload Window";
    if (
        (await vscode.window.showInformationMessage(`Altinn Custom Components ${release.version} is installed. Reload to use it.`, reload)) === reload
    ) {
        await vscode.commands.executeCommand("workbench.action.reloadWindow");
    }
}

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

/** Whether the document is one of the files {@link USE_FILE_GLOBS} names. */
function isUseFile(document: vscode.TextDocument): boolean {
    return document.uri.scheme === "file" && USE_FILE_GLOBS.some((glob) => vscode.languages.match({ pattern: glob }, document) > 0);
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

/** File edits as one workspace edit, so one undo puts every file back. */
function workspaceEdit(files: FileEdits[]): vscode.WorkspaceEdit {
    const edit = new vscode.WorkspaceEdit();
    for (const file of files) {
        for (const change of file.edits) {
            const range = new vscode.Range(positionIn(file.text, change.offset), positionIn(file.text, change.offset + change.length));
            edit.replace(vscode.Uri.file(file.path), range, change.newText);
        }
    }
    return edit;
}
