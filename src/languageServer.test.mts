import { after, before, describe, it } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

import { LayoutLanguageServer, offsetAt, positionAt } from "./languageServer.ts";
import type { JsonRpcMessage } from "./jsonRpc.ts";

const root = mkdtempSync(join(tmpdir(), "language-server-"));
const app = join(root, "my-app", "App");
const appTexts = join(app, "config", "texts", "resource.nb.json");
const layoutPath = join(app, "ui", "form", "layouts", "Page.json");
const layoutUri = pathToFileURL(layoutPath).href;

function write(path: string, content: unknown): void {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 4));
}

const layoutText = JSON.stringify(
    {
        data: {
            layout: [
                {
                    id: "a",
                    type: "Custom",
                    tagName: "custom-header-text",
                    resourceBindings: { title: "resource.title", other: "resource.unknown" },
                    textResourceBindings: { title: "resource.unknown.text" }
                }
            ]
        }
    },
    null,
    4
);

/** The LSP position just inside the quoted string in the text. */
function at(text: string, quoted: string, into = 2): { line: number; character: number } {
    const offset = text.indexOf(quoted);
    assert.notEqual(offset, -1, `${quoted} is not in the text`);
    return positionAt(text, offset + into);
}

let nextId = 1;
function request(server: LayoutLanguageServer, method: string, params?: unknown): JsonRpcMessage | undefined {
    return server.handle({ jsonrpc: "2.0", id: nextId++, method, params });
}

function hover(
    server: LayoutLanguageServer,
    uri: string,
    position: { line: number; character: number }
): { contents: { kind: string; value: string } } | null {
    return request(server, "textDocument/hover", { textDocument: { uri }, position })?.result as { contents: { kind: string; value: string } } | null;
}

before(() => {
    write(appTexts, { language: "nb", resources: [{ id: "resource.title", value: "Tittel fra appen" }] });
    write(join(app, "wwwroot", "altinn-studio-custom-components", "resource.nb.json"), {
        language: "nb",
        resources: [{ id: "resource.title", value: "Pakkens tittel" }]
    });
    write(join(app, "wwwroot", "altinn-studio-custom-components", "package.json"), { version: "17.16.0" });
    write(layoutPath, layoutText);
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("initialize and shutdown", () => {
    it("offers hover and whole-document sync, and logs the client", () => {
        const logged: string[] = [];
        const server = new LayoutLanguageServer((line) => logged.push(line));
        const answer = request(server, "initialize", { clientInfo: { name: "Visual Studio", version: "18.0" } });
        assert.deepEqual((answer?.result as { capabilities: unknown }).capabilities, {
            textDocumentSync: { openClose: true, change: 1 },
            hoverProvider: true
        });
        assert.deepEqual(logged, ["initialize from Visual Studio 18.0"]);
    });

    it("exits with 0 only after a shutdown request", () => {
        const server = new LayoutLanguageServer();
        assert.equal(server.exitCode, 1);
        assert.deepEqual(request(server, "shutdown"), { jsonrpc: "2.0", id: nextId - 1, result: null });
        assert.equal(server.exitCode, 0);
    });
});

describe("hover", () => {
    it("shows a known id's texts in a layout file, read from disk when the editor has not sent it", () => {
        const result = hover(new LayoutLanguageServer(), layoutUri, at(layoutText, '"resource.title"'));
        assert.equal(result?.contents.kind, "markdown");
        assert.match(
            result?.contents.value ?? "",
            /\| Bokmål \| Tittel fra appen<br>Package: Pakkens tittel \| From the app, replaces the package 17\.16\.0 \|/
        );
    });

    it("gives the range of the whole string, quotes included", () => {
        const result = request(new LayoutLanguageServer(), "textDocument/hover", {
            textDocument: { uri: layoutUri },
            position: at(layoutText, '"resource.title"')
        })?.result as { range: { start: { line: number; character: number }; end: { line: number; character: number } } };
        const start = offsetAt(layoutText, result.range.start);
        assert.equal(layoutText.slice(start, offsetAt(layoutText, result.range.end)), '"resource.title"');
    });

    it("uses the text the editor sent over what is on disk, and follows its changes", () => {
        const server = new LayoutLanguageServer();
        const edited = layoutText.replace("resource.title", "resource.missing.one");
        server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: layoutUri, text: edited, version: 1 } } });
        assert.match(hover(server, layoutUri, at(edited, '"resource.missing.one"'))?.contents.value ?? "", /not in the app's texts/);

        server.handle({
            jsonrpc: "2.0",
            method: "textDocument/didChange",
            params: { textDocument: { uri: layoutUri, version: 2 }, contentChanges: [{ text: layoutText }] }
        });
        assert.match(hover(server, layoutUri, at(layoutText, '"resource.title"'))?.contents.value ?? "", /Tittel fra appen/);
    });

    it("reads unsaved changes of an open resource file", () => {
        const server = new LayoutLanguageServer();
        const unsaved = JSON.stringify({ language: "nb", resources: [{ id: "resource.title", value: "Ulagret" }] });
        server.handle({
            jsonrpc: "2.0",
            method: "textDocument/didOpen",
            params: { textDocument: { uri: pathToFileURL(appTexts).href, text: unsaved, version: 1 } }
        });
        assert.match(hover(server, layoutUri, at(layoutText, '"resource.title"'))?.contents.value ?? "", /\| Ulagret<br>Package: Pakkens tittel \|/);
    });

    it("answers null outside layout files, outside strings, and for unknown ids outside resourceBindings", () => {
        const server = new LayoutLanguageServer();
        const elsewhere = join(app, "ui", "form", "Settings.json");
        write(elsewhere, layoutText);
        assert.equal(hover(server, pathToFileURL(elsewhere).href, at(layoutText, '"resource.title"')), null);
        assert.equal(hover(server, "untitled:Untitled-1", { line: 0, character: 0 }), null);
        assert.equal(hover(server, layoutUri, { line: 0, character: 0 }), null);
        assert.equal(hover(server, layoutUri, at(layoutText, '"custom-header-text"')), null);
        assert.equal(hover(server, layoutUri, at(layoutText, '"resource.unknown.text"')), null, "only resourceBindings ids are reported missing");
        assert.equal(hover(server, pathToFileURL(join(app, "ui", "form", "layouts", "Missing.json")).href, { line: 0, character: 0 }), null);
    });
});

describe("log", () => {
    it("names opened documents and hovers by file name only, never the folders around them", () => {
        const logged: string[] = [];
        const server = new LayoutLanguageServer((line) => logged.push(line));
        server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: layoutUri, text: layoutText, version: 1 } } });
        server.handle({
            jsonrpc: "2.0",
            method: "textDocument/didOpen",
            params: { textDocument: { uri: pathToFileURL(appTexts).href, text: "{}", version: 1 } }
        });
        hover(server, layoutUri, at(layoutText, '"resource.title"'));
        hover(server, layoutUri, { line: 0, character: 0 });
        hover(server, "untitled:Untitled-1", { line: 0, character: 0 });
        assert.deepEqual(logged, [
            "opened Page.json, a layout file",
            "opened resource.nb.json",
            "hover in Page.json: answered",
            "hover in Page.json: nothing to show",
            "hover in an untitled: document: nothing to show"
        ]);
        assert.ok(logged.every((line) => !line.includes("my-app")));
    });
});

describe("other messages", () => {
    it("answers an unknown request with an error and ignores notifications and $/ requests", () => {
        const server = new LayoutLanguageServer();
        assert.equal(request(server, "textDocument/completion", {})?.error?.code, -32601);
        assert.equal(server.handle({ jsonrpc: "2.0", method: "initialized", params: {} }), undefined);
        assert.equal(server.handle({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 1 } }), undefined);
        assert.deepEqual(request(server, "$/someExtension"), { jsonrpc: "2.0", id: nextId - 1, result: null });
    });

    it("answers a request that fails with an internal error rather than throwing", () => {
        const logged: string[] = [];
        const server = new LayoutLanguageServer((line) => logged.push(line));
        const answer = request(server, "textDocument/hover", { textDocument: { uri: layoutUri } });
        assert.equal(answer?.error?.code, -32603);
        assert.match(logged[0] ?? "", /^textDocument\/hover failed:/);
    });
});

describe("offsetAt and positionAt", () => {
    const text = "first\r\nsecond æ\nthird";

    it("convert between offsets and positions, Windows line endings included", () => {
        for (const offset of [0, 3, 7, 14, 16, text.length]) {
            assert.equal(offsetAt(text, positionAt(text, offset)), offset);
        }
        assert.deepEqual(positionAt(text, text.indexOf("third")), { line: 2, character: 0 });
    });

    it("keep a position past a line's end on that line, and past the last line at the end", () => {
        assert.equal(offsetAt(text, { line: 1, character: 99 }), text.indexOf("\nthird"));
        assert.equal(offsetAt(text, { line: 9, character: 0 }), text.length);
    });
});
