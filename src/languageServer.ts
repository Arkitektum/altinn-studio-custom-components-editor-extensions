import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import { TEXT_ID_PATTERN, findReferenceAt, findStringAt } from "./textReferences.ts";
import { hoverMarkdown, missingMessage } from "./presentation.ts";
import { ERROR_CODES } from "./jsonRpc.ts";
import type { JsonRpcMessage } from "./jsonRpc.ts";
import { TextStore } from "./textStore.ts";
import { isLayoutPath } from "./textStore.ts";
import { parseJsonTree } from "./jsonTree.ts";

/**
 * The language server for editors other than VS Code: Visual Studio and JetBrains Rider. It answers hover on text ids
 * in layout files, from the same modules the VS Code extension uses.
 *
 * Editors that cannot limit a server to a path, such as Rider through LSP4IJ, send it every JSON file, so the server
 * answers nothing for a file outside `App/ui/.../layouts`.
 *
 * This is a proof of concept: hover only, to find out whether each editor gives the server layout files at all next to
 * its own JSON support.
 */

interface Position {
    line: number;
    character: number;
}

interface OpenDocument {
    text: string;
    version: number;
}

export class LayoutLanguageServer {
    private readonly documents: Map<string, OpenDocument> = new Map();
    private readonly store: TextStore;
    private shutdownRequested = false;
    private readonly log: (line: string) => void;

    constructor(log: (line: string) => void = () => undefined) {
        this.log = log;
        this.store = new TextStore({ openDocument: (path) => this.documents.get(path) });
    }

    /** Whether the client asked for a shutdown before exit, which decides the exit code. */
    get exitCode(): number {
        return this.shutdownRequested ? 0 : 1;
    }

    /** The answer to a message, or undefined for a notification. Never throws: a failing request is answered with an error. */
    handle(message: JsonRpcMessage): JsonRpcMessage | undefined {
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
                this.log(`initialize from ${client?.name ?? "an unnamed client"} ${client?.version ?? ""}`.trim());
                return {
                    capabilities: { textDocumentSync: { openClose: true, change: 1 }, hoverProvider: true },
                    serverInfo: { name: "Altinn Custom Components language server" }
                };
            }
            case "shutdown":
                this.shutdownRequested = true;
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
            default:
                if (message.id !== undefined && message.id !== null && !message.method?.startsWith("$/")) {
                    throw new RequestError(ERROR_CODES.methodNotFound, `Not supported: ${message.method}`);
                }
                return undefined;
        }
    }

    private hover(uri: string, position: Position): unknown {
        const path = toPath(uri);
        if (!path || !isLayoutPath(path)) {
            return null;
        }
        const text = this.store.readText(path);
        const texts = text === undefined ? undefined : this.store.forLayout(path)?.texts;
        if (text === undefined || !texts) {
            return null;
        }
        const tree = parseJsonTree(text);
        const offset = offsetAt(text, position);
        const node = findStringAt(tree, offset);
        if (!node) {
            return null;
        }
        const range = { start: positionAt(text, node.offset), end: positionAt(text, node.offset + node.length) };
        const info = texts.get(node.value);
        if (info) {
            return { contents: { kind: "markdown", value: hoverMarkdown(info, texts.packageVersion) }, range };
        }
        const reference = findReferenceAt(tree, offset);
        if (reference?.kind === "resourceBindings" && TEXT_ID_PATTERN.test(node.value)) {
            return { contents: { kind: "markdown", value: missingMessage(node.value) }, range };
        }
        return null;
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
