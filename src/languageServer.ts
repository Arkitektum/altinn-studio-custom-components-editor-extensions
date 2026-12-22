import { basename, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";

import type { AppTexts, TextInfo } from "./appTexts.ts";
import { LatestPackageVersion, packageVersionHint } from "./packageVersion.ts";
import { TEXT_ID_PATTERN, findReferenceAt, findReferences, findStringAt } from "./textReferences.ts";
import {
    bindingEntries,
    bindingKeyHover,
    bindingKeyMarkdown,
    completionEntry,
    componentLines,
    componentMarkdown,
    copiedEntryMessage,
    duplicateMessage,
    entryHoverMarkdown,
    entryUsageMessage,
    hoverMarkdown,
    inlinePreviews,
    missingMessage,
    nearMatchMessage,
    packageVersionMessage,
    removeAllCopiesTitle,
    removeCopyTitle,
    textRows,
    unusedEntryMessage,
    usePackageIdTitle
} from "./presentation.ts";
import { bindingKeyInfo, findBindingKeyAt } from "./bindingKeys.ts";
import { componentHover, findTagNameAt } from "./componentHover.ts";
import { duplicateEntryIds, findPackageDuplicates, fixedIds, planUsePackageId } from "./packageDuplicates.ts";
import { entryUsage, referenceIdInLayout, referenceIdInResourceFile, referenceLocations } from "./textUsages.ts";
import { findAppFolder, findPackageFolder, findResourceFile } from "./textStore.ts";
import { findCopiedEntries, removalEdits } from "./resourceCopies.ts";
import { findTextUses, findUnusedEntries } from "./unusedTexts.ts";
import { planRename, renameRefusal } from "./rename.ts";
import type { BindingDefaults } from "./bindingKeys.ts";
import type { BindingKeyHover } from "./presentation.ts";
import type { ComponentHover } from "./componentHover.ts";
import type { CopiedEntry } from "./resourceCopies.ts";
import { ERROR_CODES } from "./jsonRpc.ts";
import type { EntryUsage } from "./textUsages.ts";
import type { FileEdits } from "./rename.ts";
import type { JsonRpcMessage } from "./jsonRpc.ts";
import type { JsonString } from "./jsonTree.ts";
import type { PackageDuplicate } from "./packageDuplicates.ts";
import type { Release } from "./updateCheck.ts";
import { TextStore } from "./textStore.ts";
import { checkForUpdate } from "./updateCheck.ts";
import { definitionTargets } from "./appTexts.ts";
import { findDataBindingAt } from "./dataModels.ts";
import { findNearMatches } from "./nearMatches.ts";
import { isLayoutPath } from "./textStore.ts";
import { layoutDiagnostics } from "./layoutDiagnostics.ts";
import { parseJsonTree } from "./jsonTree.ts";

/**
 * The language server for editors other than VS Code: Visual Studio and JetBrains Rider. It answers hover, completion,
 * go to definition, references, rename, quick fixes, inline previews (inlay hints), and warnings and hints (pulled
 * diagnostics), from the same modules the VS Code extension uses. Visual Studio cannot show Markdown in its tooltips,
 * so it asks `altinn/textInfo` for the same texts as plain rows instead.
 *
 * Editors that cannot limit a server to a path, such as Rider through LSP4IJ, send it every JSON file, so the server
 * answers nothing for a file that is not a layout (`App/ui/.../layouts`), one of the app's own resource files
 * (`App/config/texts`) or the app's `App/package.json`.
 */

interface Position {
    line: number;
    character: number;
}

interface Range {
    start: Position;
    end: Position;
}

/** The string under a position in a layout, and the texts of the id it names. */
interface Lookup {
    node: JsonString;
    range: Range;
    texts: AppTexts;
    /** Undefined for an id the layout names in `resourceBindings` that neither source has. */
    info?: TextInfo;
}

interface OpenDocument {
    text: string;
    version: number;
}

/** What the server needs to look for a newer release once the editor has started it. Left out, it never looks. */
export interface ServerUpdateCheck {
    currentVersion: string;
    /** The file the time of the last check and a skipped version are kept in. */
    statePath: string;
    latestRelease(): Promise<Release | undefined>;
    /** How long after the editor's `initialized` the check waits. */
    delayMs: number;
    now?(): number;
}

/** The name our Visual Studio extension gives in `initialize`. Visual Studio has its own gallery for updates. */
const VISUAL_STUDIO_CLIENT = "Visual Studio";

export class LayoutLanguageServer {
    private readonly documents: Map<string, OpenDocument> = new Map();
    private readonly store: TextStore;
    private shutdownRequested = false;
    /**
     * The client's `initializationOptions`, with the defaults of the VS Code extension's settings: the language
     * completion rows and inline previews show, how long a preview may be, and whether previews and warnings are on.
     */
    private previewLanguage = "nb";
    private inlinePreviewEnabled = true;
    private inlinePreviewMaxLength = 40;
    private diagnosticsEnabled = true;
    private readonly log: (line: string) => void;
    /** Writes a message of the server's own to the editor. Without it the server only answers. */
    private readonly send: ((message: JsonRpcMessage) => void) | undefined;
    private readonly updateCheck: ServerUpdateCheck | undefined;
    private updateCheckWanted = false;
    private readonly latestVersion: LatestPackageVersion | undefined;
    private packageVersionCheckWanted = true;
    private canRefreshDiagnostics = false;
    private canShowDocument = false;
    private nextRequestId = 1;
    private readonly pendingRequests: Map<string, (result: unknown) => void> = new Map();
    private updateTimer: ReturnType<typeof setTimeout> | undefined;
    /** Settles when the update check has run, for tests. */
    updateCheckDone: Promise<void> | undefined;

    constructor(
        log: (line: string) => void = () => undefined,
        options: {
            send?: (message: JsonRpcMessage) => void;
            updateCheck?: ServerUpdateCheck;
            /** Looks up the components package's latest version on npm. Left out, the server never looks. */
            latestPackageVersion?: () => Promise<string | undefined>;
        } = {}
    ) {
        this.log = log;
        this.send = options.send;
        this.updateCheck = options.updateCheck;
        const fetchLatest = options.latestPackageVersion;
        this.latestVersion = fetchLatest ? new LatestPackageVersion(fetchLatest, () => this.refreshDiagnostics()) : undefined;
        this.store = new TextStore({ openDocument: (path) => this.documents.get(path) });
    }

    /** Whether the client asked for a shutdown before exit, which decides the exit code. */
    get exitCode(): number {
        return this.shutdownRequested ? 0 : 1;
    }

    /** The answer to a message, or undefined for a notification. Never throws: a failing request is answered with an error. */
    handle(message: JsonRpcMessage): JsonRpcMessage | undefined {
        // The editor's answer to one of the server's own requests.
        if (message.method === undefined && typeof message.id === "string" && this.pendingRequests.has(message.id)) {
            const resolve = this.pendingRequests.get(message.id)!;
            this.pendingRequests.delete(message.id);
            resolve(message.error ? undefined : message.result);
            return undefined;
        }
        const isRequest = message.id !== undefined && message.id !== null && typeof message.method === "string";
        try {
            const result = this.dispatch(message);
            return isRequest ? { jsonrpc: "2.0", id: message.id, result: result ?? null } : undefined;
        } catch (error) {
            const known = error instanceof RequestError;
            if (!known) {
                this.log(`${message.method} failed: ${(error as Error).stack ?? String(error)}`);
            }
            return isRequest
                ? {
                      jsonrpc: "2.0",
                      id: message.id,
                      error: known
                          ? { code: error.code, message: error.message }
                          : { code: ERROR_CODES.internalError, message: (error as Error).message }
                  }
                : undefined;
        }
    }

    private dispatch(message: JsonRpcMessage): unknown {
        const params = (message.params ?? {}) as Record<string, unknown>;
        switch (message.method) {
            case "initialize": {
                const client = params.clientInfo as { name?: string; version?: string } | undefined;
                const options = (params.initializationOptions ?? {}) as Record<string, unknown>;
                if (typeof options.previewLanguage === "string") {
                    this.previewLanguage = options.previewLanguage;
                }
                if (typeof options.inlinePreviewEnabled === "boolean") {
                    this.inlinePreviewEnabled = options.inlinePreviewEnabled;
                }
                if (typeof options.inlinePreviewMaxLength === "number") {
                    this.inlinePreviewMaxLength = options.inlinePreviewMaxLength;
                }
                if (typeof options.diagnosticsEnabled === "boolean") {
                    this.diagnosticsEnabled = options.diagnosticsEnabled;
                }
                this.updateCheckWanted = client?.name !== VISUAL_STUDIO_CLIENT && options.updateCheck !== false;
                this.packageVersionCheckWanted = options.packageVersionCheck !== false;
                const capabilities = params.capabilities as
                    { window?: { showDocument?: { support?: boolean } }; workspace?: { diagnostics?: { refreshSupport?: boolean } } } | undefined;
                this.canShowDocument = capabilities?.window?.showDocument?.support === true;
                this.canRefreshDiagnostics = capabilities?.workspace?.diagnostics?.refreshSupport === true;
                this.log(`initialize from ${client?.name ?? "an unnamed client"} ${client?.version ?? ""}`.trim());
                return {
                    capabilities: {
                        textDocumentSync: { openClose: true, change: 1 },
                        hoverProvider: true,
                        completionProvider: { triggerCharacters: ['"', "."] },
                        inlayHintProvider: true,
                        definitionProvider: true,
                        referencesProvider: true,
                        renameProvider: { prepareProvider: true },
                        codeActionProvider: { codeActionKinds: ["quickfix"] },
                        // A layout's warnings change when its app's resource files do.
                        diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false }
                    },
                    serverInfo: { name: "Altinn Custom Components language server" }
                };
            }
            case "initialized":
                this.scheduleUpdateCheck();
                return undefined;
            case "shutdown":
                this.shutdownRequested = true;
                clearTimeout(this.updateTimer);
                return null;
            case "textDocument/didOpen": {
                const document = params.textDocument as { uri: string; text: string; version: number };
                this.setDocument(document.uri, document.text, document.version);
                const path = toPath(document.uri);
                this.log(`opened ${fileName(document.uri)}${path && isLayoutPath(path) ? ", a layout file" : ""}`);
                return undefined;
            }
            case "textDocument/didChange": {
                const document = params.textDocument as { uri: string; version: number };
                const changes = params.contentChanges as { text: string; range?: unknown }[];
                // The server asks for whole documents (change: 1), so the last change holds all of the text.
                const last = changes[changes.length - 1];
                if (last && last.range === undefined) {
                    this.setDocument(document.uri, last.text, document.version);
                }
                return undefined;
            }
            case "textDocument/didClose": {
                const path = toPath((params.textDocument as { uri: string }).uri);
                if (path) {
                    this.documents.delete(path);
                }
                return undefined;
            }
            case "textDocument/hover": {
                const uri = (params.textDocument as { uri: string }).uri;
                const result = this.hover(uri, params.position as Position);
                this.log(`hover in ${fileName(uri)}: ${result ? "answered" : "nothing to show"}`);
                return result;
            }
            case "textDocument/completion": {
                const uri = (params.textDocument as { uri: string }).uri;
                const result = this.completion(uri, params.position as Position);
                this.log(`completion in ${fileName(uri)}: ${result ? `${result.items.length} rows` : "not in a text id or binding"}`);
                return result;
            }
            case "textDocument/definition": {
                const uri = (params.textDocument as { uri: string }).uri;
                const result = this.definition(uri, params.position as Position);
                this.log(`definition in ${fileName(uri)}: ${result.length} ${result.length === 1 ? "entry" : "entries"}`);
                return result;
            }
            case "textDocument/references":
                return this.references(
                    (params.textDocument as { uri: string }).uri,
                    params.position as Position,
                    (params.context as { includeDeclaration?: boolean } | undefined)?.includeDeclaration === true
                );
            case "textDocument/prepareRename":
                return this.prepareRename((params.textDocument as { uri: string }).uri, params.position as Position);
            case "textDocument/rename": {
                const uri = (params.textDocument as { uri: string }).uri;
                const result = this.rename(uri, params.position as Position, String(params.newName));
                this.log(`rename in ${fileName(uri)}: ${Object.keys(result.changes).length} files`);
                return result;
            }
            case "textDocument/codeAction":
                return this.codeActions((params.textDocument as { uri: string }).uri, params.range as Range);
            case "textDocument/inlayHint":
                return this.inlayHints((params.textDocument as { uri: string }).uri, params.range as Range | undefined);
            case "textDocument/diagnostic":
                return { kind: "full", items: this.diagnostics((params.textDocument as { uri: string }).uri) };
            case "altinn/textInfo":
                return this.textInfo(
                    (params.textDocument as { uri: string }).uri,
                    params.position as Position | undefined,
                    params.id as string | undefined
                );
            default:
                if (message.id !== undefined && message.id !== null && !message.method?.startsWith("$/")) {
                    throw new RequestError(ERROR_CODES.methodNotFound, `Not supported: ${message.method}`);
                }
                return undefined;
        }
    }

    /**
     * Rider gets no updates for a language server it runs from a folder, so the server looks for a newer release itself,
     * at most once a day, and offers its release page in a message. Not for Visual Studio, which has its gallery.
     */
    private scheduleUpdateCheck(): void {
        const check = this.updateCheck;
        if (!check || !this.send || !this.updateCheckWanted || this.updateTimer) {
            return;
        }
        this.updateCheckDone = new Promise((resolve) => {
            this.updateTimer = setTimeout(() => {
                checkForUpdate(
                    {
                        now: check.now ?? (() => Date.now()),
                        getState: (key) => readState(check.statePath)[key],
                        setState: async (key, value) => writeState(check.statePath, { ...readState(check.statePath), [key]: value }),
                        latestRelease: () => check.latestRelease(),
                        ask: async (message, ...actions) => {
                            const answer = await this.request("window/showMessageRequest", {
                                type: 3,
                                message,
                                actions: actions.map((title) => ({ title }))
                            });
                            return (answer as { title?: string } | null | undefined)?.title;
                        },
                        open: (url) => {
                            if (this.canShowDocument) {
                                void this.request("window/showDocument", { uri: url, external: true });
                            } else {
                                this.send?.({
                                    jsonrpc: "2.0",
                                    method: "window/showMessage",
                                    params: { type: 3, message: `Download it from ${url}` }
                                });
                            }
                        }
                    },
                    check.currentVersion,
                    false
                )
                    .catch((error: unknown) => this.log(`update check failed: ${error instanceof Error ? error.message : String(error)}`))
                    .finally(resolve);
            }, check.delayMs);
            this.updateTimer.unref?.();
        });
    }

    /** Sends a request of the server's own and resolves to the editor's answer, or undefined for an error. */
    private request(method: string, params: unknown): Promise<unknown> {
        const id = `altinn-${this.nextRequestId++}`;
        return new Promise((resolve) => {
            this.pendingRequests.set(id, resolve);
            this.send?.({ jsonrpc: "2.0", id, method, params });
        });
    }

    private hover(uri: string, position: Position): unknown {
        const entry = this.entryLookup(uri, position);
        if (entry) {
            return {
                contents: { kind: "markdown", value: entryHoverMarkdown(entry.usage.info, entry.usage.layouts, entry.packageVersion) },
                range: entry.range
            };
        }
        const key = this.keyLookup(uri, position);
        if (key) {
            return { contents: { kind: "markdown", value: bindingKeyMarkdown(key.hover, key.packageVersion) }, range: key.range };
        }
        const component = this.componentLookup(uri, position);
        if (component) {
            return {
                contents: { kind: "markdown", value: componentMarkdown(component.hover, component.texts, this.previewLanguage) },
                range: component.range
            };
        }
        const found = this.lookup(uri, position);
        if (!found) {
            return null;
        }
        const value = found.info ? hoverMarkdown(found.info, found.texts.packageVersion) : missingMessage(found.node.value);
        return { contents: { kind: "markdown", value }, range: found.range };
    }

    /**
     * Every id the layout can name, at a position inside a text id's string. Each row leads with the id's text and has
     * the id beside it, and choosing it replaces what is between the quotes with the id.
     */
    private completion(uri: string, position: Position): { isIncomplete: false; items: unknown[] } | null {
        return this.bindingCompletion(uri, position) ?? this.idCompletion(uri, position);
    }

    /** Inside `dataModelBindings`: the model's paths with their types, or the app's data types in an object binding's `dataType`. */
    private bindingCompletion(uri: string, position: Position): { isIncomplete: false; items: unknown[] } | null {
        const path = toPath(uri);
        const layout = this.layout(uri);
        const binding = layout ? findDataBindingAt(parseJsonTree(layout.text), offsetAt(layout.text, position)) : undefined;
        if (!path || !layout || !binding) {
            return null;
        }
        const { node } = binding;
        const end = node.closed ? node.offset + node.length - 1 : node.offset + node.length;
        const range = { start: positionAt(layout.text, node.offset + 1), end: positionAt(layout.text, end) };
        const entries = bindingEntries(binding, this.store.modelFor(path, binding.dataType), this.store.modelDataTypes(path));
        return {
            isIncomplete: false,
            items: entries.map((entry) => ({
                label: entry.label,
                labelDetails: { description: entry.description },
                kind: 5,
                sortText: entry.sortText,
                filterText: entry.label,
                textEdit: { range, newText: entry.label }
            }))
        };
    }

    /** Text ids inside a text id's string. */
    private idCompletion(uri: string, position: Position): { isIncomplete: false; items: unknown[] } | null {
        const layout = this.layout(uri);
        const reference = layout ? findReferenceAt(parseJsonTree(layout.text), offsetAt(layout.text, position)) : undefined;
        if (!layout || !reference) {
            return null;
        }
        const { node } = reference;
        const end = node.closed ? node.offset + node.length - 1 : node.offset + node.length;
        const range = { start: positionAt(layout.text, node.offset + 1), end: positionAt(layout.text, end) };
        const { texts } = layout;
        const items = texts.ids.map((id) => {
            const entry = completionEntry(texts, id, this.previewLanguage);
            return {
                label: entry.text,
                labelDetails: { description: id },
                kind: 1,
                filterText: entry.filterText,
                sortText: id,
                textEdit: { range, newText: id },
                ...(entry.detail ? { detail: entry.detail } : {}),
                ...(entry.info ? { documentation: { kind: "markdown", value: hoverMarkdown(entry.info, texts.packageVersion) } } : {})
            };
        });
        return { isIncomplete: false, items };
    }

    /**
     * The hover's texts as plain rows, for an id given by name or by a position on it. With a position, the answer also
     * has the string's range, and an id that neither source has is answered with a message and no rows.
     */
    private textInfo(uri: string, position: Position | undefined, id: string | undefined): unknown {
        if (id !== undefined) {
            const texts = this.layout(uri)?.texts;
            const info = texts?.get(id);
            return texts && info ? { id, rows: textRows(info, texts.packageVersion) } : null;
        }
        const entry = position ? this.entryLookup(uri, position) : undefined;
        if (entry) {
            return {
                id: entry.usage.info.id,
                range: entry.range,
                rows: textRows(entry.usage.info, entry.packageVersion),
                message: entryUsageMessage(entry.usage.layouts)
            };
        }
        const key = position ? this.keyLookup(uri, position) : undefined;
        if (key) {
            const { hover } = key;
            return {
                id: `${hover.key} in ${hover.tagName}`,
                range: key.range,
                rows: hover.defaultInfo ? textRows(hover.defaultInfo, key.packageVersion) : [],
                message: [...hover.notes, ...hover.groupKeys.map((line) => `  ${line}`)].join("\n")
            };
        }
        const component = position ? this.componentLookup(uri, position) : undefined;
        if (component) {
            return {
                id: component.hover.tagName,
                range: component.range,
                rows: [],
                message: componentLines(component.hover, component.texts, this.previewLanguage).join("\n")
            };
        }
        const found = position ? this.lookup(uri, position) : undefined;
        if (!found) {
            return null;
        }
        return found.info
            ? { id: found.info.id, range: found.range, rows: textRows(found.info, found.texts.packageVersion) }
            : { id: found.node.value, range: found.range, rows: [], message: missingMessage(found.node.value) };
    }

    /**
     * The entries of the known id at a position in the resource files its texts come from, the preview language's
     * first. Each location covers the id's quoted value in `"id": "<id>"`.
     */
    private definition(uri: string, position: Position): { uri: string; range: Range }[] {
        const found = this.lookup(uri, position);
        if (!found?.info) {
            return [];
        }
        return definitionTargets(found.texts, found.info, this.previewLanguage, (path) => this.store.readText(path)).map((target) => ({
            uri: pathToFileURL(target.path).href,
            range: { start: positionAt(target.text, target.offset), end: positionAt(target.text, target.offset + target.length) }
        }));
    }

    /**
     * Every use of the id under the caret in the app's layouts, and with the declarations its resource file entries. The
     * caret can be on an id in a layout or on an entry's id in one of the app's resource files.
     */
    private references(uri: string, position: Position, includeDeclaration: boolean): { uri: string; range: Range }[] {
        const path = toPath(uri);
        const text = path ? this.store.readText(path) : undefined;
        if (!path || text === undefined) {
            return [];
        }
        const offset = offsetAt(text, position);
        const file = findResourceFile(path);
        let found: { id: string; texts: AppTexts; layouts: { path: string; text: string }[] } | undefined;
        if (file) {
            const id = referenceIdInResourceFile(text, offset);
            found = id ? { id, texts: this.store.forApp(file.appFolder).texts, layouts: this.store.layoutsOfApp(file.appFolder) } : undefined;
        } else {
            const layout = this.layout(uri);
            const id = layout ? referenceIdInLayout(parseJsonTree(layout.text), offset, layout.texts) : undefined;
            found = layout && id ? { id, texts: layout.texts, layouts: this.store.appLayouts(path) } : undefined;
        }
        if (!found) {
            return [];
        }
        return referenceLocations(found.id, found.texts, found.layouts, {
            includeDeclaration,
            previewLanguage: this.previewLanguage,
            readText: (file) => this.store.readText(file)
        }).map((usage) => ({
            uri: pathToFileURL(usage.path).href,
            range: { start: positionAt(usage.text, usage.offset), end: positionAt(usage.text, usage.offset + usage.length) }
        }));
    }

    /** The id under the cursor, between its quotes, when it is one of the app's own that can be renamed. */
    private prepareRename(uri: string, position: Position): { range: Range; placeholder: string } {
        const { node, texts, text } = this.renameTarget(uri, position);
        const refusal = renameRefusal(texts, node.value);
        if (refusal) {
            throw new RequestError(ERROR_CODES.requestFailed, refusal);
        }
        return { range: { start: positionAt(text, node.offset + 1), end: positionAt(text, node.offset + node.length - 1) }, placeholder: node.value };
    }

    /** The edits that rename the id under the cursor in every layout of the app and in its resource files. */
    private rename(uri: string, position: Position, newName: string): { changes: Record<string, { range: Range; newText: string }[]> } {
        const { node, texts } = this.renameTarget(uri, position);
        const path = toPath(uri) as string;
        const plan = planRename(
            texts,
            this.store.textUseSources(findAppFolder(path)!, path),
            (file) => this.store.readText(file),
            node.value,
            newName
        );
        if ("refusal" in plan) {
            throw new RequestError(ERROR_CODES.requestFailed, plan.refusal);
        }
        return {
            changes: Object.fromEntries(
                plan.files.map((file) => [
                    pathToFileURL(file.path).href,
                    file.edits.map((change) => ({
                        range: { start: positionAt(file.text, change.offset), end: positionAt(file.text, change.offset + change.length) },
                        newText: change.newText
                    }))
                ])
            )
        };
    }

    /** The closed text id string at a position in a layout, or an error saying only a text id can be renamed. */
    private renameTarget(uri: string, position: Position): { node: JsonString; texts: AppTexts; text: string } {
        const layout = this.layout(uri);
        const reference = layout ? findReferenceAt(parseJsonTree(layout.text), offsetAt(layout.text, position)) : undefined;
        if (!layout || !reference?.node.closed) {
            throw new RequestError(ERROR_CODES.requestFailed, "Only a text id can be renamed here.");
        }
        return { node: reference.node, texts: layout.texts, text: layout.text };
    }

    /** The text after each known id in the range, in the preview language, with the hover's table as its tooltip. */
    private inlayHints(uri: string, range: Range | undefined): unknown[] {
        const layout = this.inlinePreviewEnabled ? this.layout(uri) : undefined;
        if (!layout) {
            return [];
        }
        const visible = range ? { start: offsetAt(layout.text, range.start), end: offsetAt(layout.text, range.end) } : undefined;
        const references = findReferences(parseJsonTree(layout.text));
        return inlinePreviews(references, layout.texts, this.previewLanguage, this.inlinePreviewMaxLength, visible).map((preview) => ({
            position: positionAt(layout.text, preview.offset),
            label: preview.label,
            paddingLeft: true,
            tooltip: { kind: "markdown", value: preview.tooltip }
        }));
    }

    /**
     * A warning on each id in `resourceBindings` that neither the app nor the package has, and a hint on each known id
     * without a text in some of the app's languages, as in VS Code.
     */
    private diagnostics(uri: string): unknown[] {
        const packageJson = this.diagnosticsEnabled && this.packageVersionCheckWanted ? this.packageVersionDiagnostic(uri) : undefined;
        if (packageJson) {
            return packageJson;
        }
        const copies = this.diagnosticsEnabled ? this.copies(uri) : undefined;
        if (copies) {
            const hint = (node: JsonString, message: string) => ({
                range: { start: positionAt(copies.text, node.offset), end: positionAt(copies.text, node.offset + node.length) },
                severity: 4,
                source: "Altinn Custom Components",
                message
            });
            const app = this.store.forApp(copies.appFolder);
            const unused = app.usageRules
                ? findUnusedEntries(copies.text, app.texts, app.usageRules, findTextUses(this.store.textUseSources(copies.appFolder)))
                : [];
            const duplicates = this.duplicates(copies.appFolder);
            const fixed = app.usageRules ? fixedIds(app.usageRules, this.store.textUseSources(copies.appFolder)) : undefined;
            const near = findNearMatches(copies.text, copies.language, app.texts, duplicates, fixed);
            return [
                ...copies.entries.map((copy) => hint(copy.idNode, copiedEntryMessage(copy.id, copies.language))),
                ...duplicateEntryIds(copies.text, duplicates).map((idNode) => {
                    const duplicate = duplicates.get(idNode.value)!;
                    return hint(idNode, duplicateMessage(idNode.value, duplicate.packageIds, duplicate.namedOutsideLayouts));
                }),
                ...near.map((match) => hint(match.idNode, nearMatchMessage(match.idNode.value, copies.language, match.matches))),
                // Tag 1 is Unnecessary: shown faded, as editors show code nothing uses.
                ...unused.map((idNode) => ({ ...hint(idNode, unusedEntryMessage(idNode.value)), tags: [1] }))
            ];
        }
        const layout = this.diagnosticsEnabled ? this.layout(uri) : undefined;
        if (!layout) {
            return [];
        }
        const { text, texts } = layout;
        const path = toPath(uri)!;
        const appFolder = findAppFolder(path);
        const duplicates = appFolder ? this.duplicates(appFolder) : undefined;
        return layoutDiagnostics(parseJsonTree(text), texts, (dataType) => this.store.modelFor(path, dataType), duplicates).map((problem) => ({
            range: { start: positionAt(text, problem.node.offset), end: positionAt(text, problem.node.offset + problem.node.length) },
            severity: problem.severity === "warning" ? 2 : 4,
            source: "Altinn Custom Components",
            message: problem.message
        }));
    }

    /**
     * The quick fixes in the range. In an app resource file, for the copied entries: removing that entry, and removing
     * every copied entry in the file when there are more. In a resource file and a layout, for an id with a package
     * duplicate: switching the app to the package's id.
     */
    private codeActions(uri: string, range: Range): unknown[] {
        const copies = this.copies(uri);
        if (!copies) {
            return this.usePackageIdActions(uri, range);
        }
        const { text, entries } = copies;
        const start = offsetAt(text, range.start);
        const end = offsetAt(text, range.end);
        const here = entries.filter((copy) => copy.idNode.offset <= end && copy.idNode.offset + copy.idNode.length >= start);
        const action = (title: string, indexes: number[], isPreferred: boolean) => ({
            title,
            kind: "quickfix",
            isPreferred,
            edit: {
                changes: {
                    [uri]: removalEdits(text, indexes).map((removal) => ({
                        range: { start: positionAt(text, removal.offset), end: positionAt(text, removal.offset + removal.length) },
                        newText: ""
                    }))
                }
            }
        });
        return [
            ...this.usePackageIdActions(uri, range),
            ...here.map((copy) => action(removeCopyTitle(copy.id), [copy.index], true)),
            ...(here.length > 0 && entries.length > 1
                ? [
                      action(
                          removeAllCopiesTitle(entries.length),
                          entries.map((copy) => copy.index),
                          false
                      )
                  ]
                : [])
        ];
    }

    /**
     * The quick fixes that switch an app-only id in the range to a package id with the same texts, one per package id:
     * every layout of the app is changed and the id's entry removed from each of the app's resource files.
     */
    private usePackageIdActions(uri: string, range: Range): unknown[] {
        const path = toPath(uri);
        const resourceFile = path ? findResourceFile(path) : undefined;
        const appFolder = resourceFile?.appFolder ?? (path && isLayoutPath(path) ? findAppFolder(path) : undefined);
        const text = path && appFolder ? this.store.readText(path) : undefined;
        if (!path || !appFolder || text === undefined) {
            return [];
        }
        const duplicates = this.duplicates(appFolder);
        const nodes = resourceFile
            ? duplicateEntryIds(text, duplicates)
            : findReferences(parseJsonTree(text))
                  .map((reference) => reference.node)
                  .filter((node) => node.closed && duplicates.has(node.value));
        const start = offsetAt(text, range.start);
        const end = offsetAt(text, range.end);
        const ids = [...new Set(nodes.filter((node) => node.offset <= end && node.offset + node.length >= start).map((node) => node.value))];
        const texts = this.store.forApp(appFolder).texts;
        const layouts = this.store.layoutsOfApp(appFolder, resourceFile ? undefined : path);
        return ids.flatMap((id) => {
            const duplicate = duplicates.get(id)!;
            return duplicate.replaceable
                ? duplicate.packageIds.map((packageId, index) => ({
                      title: usePackageIdTitle(id, packageId),
                      kind: "quickfix",
                      isPreferred: index === 0 && duplicate.packageIds.length === 1,
                      edit: { changes: workspaceChanges(planUsePackageId(texts, layouts, (file) => this.store.readText(file), id, packageId)) }
                  }))
                : [];
        });
    }

    /** The app's ids whose texts the package has under ids of its own, judged by the package's rules when it has them. */
    private duplicates(appFolder: string): Map<string, PackageDuplicate> {
        const app = this.store.forApp(appFolder);
        return findPackageDuplicates(app.texts, app.usageRules, app.usageRules ? this.store.textUseSources(appFolder) : undefined);
    }

    /** An app resource file's text, language and the entries that copy the package, or undefined for any other file. */
    private copies(uri: string): { text: string; language: string; appFolder: string; entries: CopiedEntry[] } | undefined {
        const path = toPath(uri);
        const file = path ? findResourceFile(path) : undefined;
        const text = path && file ? this.store.readText(path) : undefined;
        if (!file || text === undefined) {
            return undefined;
        }
        return {
            text,
            language: file.language,
            appFolder: file.appFolder,
            entries: findCopiedEntries(text, file.language, this.store.forApp(file.appFolder).texts)
        };
    }

    /** A layout file's text, its app's texts and the package's resourceBindings defaults, or undefined for any other file. */
    private layout(uri: string): { text: string; texts: AppTexts; bindingDefaults?: BindingDefaults } | undefined {
        const path = toPath(uri);
        if (!path || !isLayoutPath(path)) {
            return undefined;
        }
        const text = this.store.readText(path);
        const found = text === undefined ? undefined : this.store.forLayout(path);
        return text !== undefined && found
            ? { text, texts: found.texts, ...(found.bindingDefaults ? { bindingDefaults: found.bindingDefaults } : {}) }
            : undefined;
    }

    /**
     * In an app's `App/package.json`, the hint on the components package's version when a newer one is out, or none.
     * Undefined for any other file. The first request starts the lookup, and the editor is asked to pull again when it
     * has an answer.
     */
    private packageVersionDiagnostic(uri: string): unknown[] | undefined {
        const path = toPath(uri);
        if (!path || basename(path) !== "package.json" || basename(dirname(path)) !== "App" || !this.latestVersion) {
            return undefined;
        }
        const text = this.store.readText(path);
        const hint =
            text === undefined
                ? undefined
                : packageVersionHint(parseJsonTree(text), findPackageFolder(dirname(path))?.version, this.latestVersion.get());
        return text !== undefined && hint
            ? [
                  {
                      range: { start: positionAt(text, hint.node.offset), end: positionAt(text, hint.node.offset + hint.node.length) },
                      severity: 4,
                      source: "Altinn Custom Components",
                      message: packageVersionMessage(hint.current, hint.latest)
                  }
              ]
            : [];
    }

    /** Asks the editor to pull diagnostics again, when it says it can be asked. */
    private refreshDiagnostics(): void {
        if (this.send && this.canRefreshDiagnostics) {
            void this.request("workspace/diagnostic/refresh", null);
        }
    }

    /** Settles when a lookup of the package's latest version in progress has, for tests. */
    packageVersionSettled(): Promise<void> {
        return this.latestVersion?.settled() ?? Promise.resolve();
    }

    /** The hover on a component's `tagName` at a position, when the package knows the component. */
    private componentLookup(uri: string, position: Position): { hover: ComponentHover; texts: AppTexts; range: Range } | undefined {
        const path = toPath(uri);
        const text = path && isLayoutPath(path) ? this.store.readText(path) : undefined;
        const found = path && text !== undefined ? this.store.forLayout(path) : undefined;
        const node = found && text !== undefined ? findTagNameAt(parseJsonTree(text), offsetAt(text, position)) : undefined;
        const hover = node && found ? componentHover(node.value, found.bindingKeys, found.bindingDefaults) : undefined;
        return text !== undefined && node && found && hover
            ? { hover, texts: found.texts, range: { start: positionAt(text, node.offset), end: positionAt(text, node.offset + node.length) } }
            : undefined;
    }

    /** The hover on a `resourceBindings` key at a position, when the package's defaults know its component. */
    private keyLookup(uri: string, position: Position): { hover: BindingKeyHover; range: Range; packageVersion?: string } | undefined {
        const layout = this.layout(uri);
        const key = layout ? findBindingKeyAt(parseJsonTree(layout.text), offsetAt(layout.text, position)) : undefined;
        const info = layout && key ? bindingKeyInfo(layout.bindingDefaults, key) : undefined;
        if (!layout || !key || !info) {
            return undefined;
        }
        return {
            hover: bindingKeyHover(key, info, layout.texts, this.previewLanguage),
            range: { start: positionAt(layout.text, key.node.offset), end: positionAt(layout.text, key.node.offset + key.node.length) },
            ...(layout.texts.packageVersion ? { packageVersion: layout.texts.packageVersion } : {})
        };
    }

    /** The entry of an app's resource file whose id the position is on, with what the hover shows of it. */
    private entryLookup(uri: string, position: Position): { usage: EntryUsage; range: Range; packageVersion?: string } | undefined {
        const path = toPath(uri);
        const file = path ? findResourceFile(path) : undefined;
        const text = path && file ? this.store.readText(path) : undefined;
        if (!file || text === undefined) {
            return undefined;
        }
        const texts = this.store.forApp(file.appFolder).texts;
        const usage = entryUsage(text, offsetAt(text, position), texts, this.store.layoutsOfApp(file.appFolder));
        if (!usage) {
            return undefined;
        }
        const range = { start: positionAt(text, usage.idNode.offset), end: positionAt(text, usage.idNode.offset + usage.idNode.length) };
        return { usage, range, packageVersion: texts.packageVersion };
    }

    /** The string at a position, when it is a known id, or an id in `resourceBindings` that neither source has. */
    private lookup(uri: string, position: Position): Lookup | undefined {
        const layout = this.layout(uri);
        if (!layout) {
            return undefined;
        }
        const tree = parseJsonTree(layout.text);
        const offset = offsetAt(layout.text, position);
        const node = findStringAt(tree, offset);
        if (!node) {
            return undefined;
        }
        const range = { start: positionAt(layout.text, node.offset), end: positionAt(layout.text, node.offset + node.length) };
        const info = layout.texts.get(node.value);
        if (info) {
            return { node, range, texts: layout.texts, info };
        }
        const reference = findReferenceAt(tree, offset);
        return reference?.kind === "resourceBindings" && TEXT_ID_PATTERN.test(node.value) ? { node, range, texts: layout.texts } : undefined;
    }

    private setDocument(uri: string, text: string, version: number): void {
        const path = toPath(uri);
        if (path) {
            this.documents.set(path, { text, version });
        }
    }
}

class RequestError extends Error {
    readonly code: number;
    constructor(code: number, message: string) {
        super(message);
        this.code = code;
    }
}

/** Only the file name of a URI for the log, since a whole path can hold the user's name. */
function fileName(uri: string): string {
    const path = toPath(uri);
    return path ? basename(path) : `an ${uri.split(":")[0]}: document`;
}

/** The file path of a `file:` URI, or undefined for any other scheme. */
function toPath(uri: string): string | undefined {
    try {
        return uri.startsWith("file:") ? fileURLToPath(uri) : undefined;
    } catch {
        return undefined;
    }
}

/** The offset of an LSP position, whose character counts UTF-16 code units within its line, as JavaScript strings do. */
export function offsetAt(text: string, position: Position): number {
    let offset = 0;
    for (let line = 0; line < position.line; line++) {
        const end = text.indexOf("\n", offset);
        if (end === -1) {
            return text.length;
        }
        offset = end + 1;
    }
    const lineEnd = text.indexOf("\n", offset);
    const lineLength = (lineEnd === -1 ? text.length : lineEnd) - offset;
    return offset + Math.min(Math.max(0, position.character), lineLength);
}

export function positionAt(text: string, offset: number): Position {
    const before = text.slice(0, offset);
    const line = before.split("\n").length - 1;
    return { line, character: offset - (before.lastIndexOf("\n") + 1) };
}

/** The update check's state file, or nothing when it is missing or unreadable. */
function readState(path: string): Record<string, unknown> {
    try {
        const value: unknown = JSON.parse(readFileSync(path, "utf8"));
        return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

/** Writes the state file. A folder the server may not write to only means the next start checks again. */
function writeState(path: string, state: Record<string, unknown>): void {
    try {
        writeFileSync(path, `${JSON.stringify(state, null, 4)}\n`);
    } catch {
        // Nothing to do: the check still ran.
    }
}

/** File edits as a workspace edit's `changes`, keyed by file URI. */
function workspaceChanges(files: FileEdits[]): Record<string, unknown[]> {
    return Object.fromEntries(
        files.map((file) => [
            pathToFileURL(file.path).href,
            file.edits.map((change) => ({
                range: { start: positionAt(file.text, change.offset), end: positionAt(file.text, change.offset + change.length) },
                newText: change.newText
            }))
        ])
    );
}
