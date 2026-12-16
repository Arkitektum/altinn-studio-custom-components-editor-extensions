import { after, afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import assert from "node:assert/strict";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

import { MessageReader, encodeMessage } from "./jsonRpc.ts";
import type { JsonRpcMessage } from "./jsonRpc.ts";

// Runs server.ts as its own process over standard input and output, the way Visual Studio and Rider start it.
const root = mkdtempSync(join(tmpdir(), "server-process-"));
after(() => rmSync(root, { recursive: true, force: true }));

// A test that fails before the server exits must not leave it running, or the test run never ends.
const started: ChildProcess[] = [];
afterEach(() => {
    for (const child of started.splice(0)) {
        child.kill();
    }
});

function startServer() {
    const child = spawn(
        process.execPath,
        ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", fileURLToPath(new URL("./server.ts", import.meta.url)), "--stdio"],
        {
            stdio: ["pipe", "pipe", "pipe"]
        }
    );
    started.push(child);
    const answers: Map<number, (message: JsonRpcMessage) => void> = new Map();
    const reader = new MessageReader(
        (message) => answers.get(message.id as number)?.(message),
        (error) => assert.fail(error)
    );
    let stdout = 0;
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.length;
        reader.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    let nextId = 1;
    return {
        child,
        stderr: () => stderr,
        stdoutBytes: () => stdout,
        request(method: string, params?: unknown): Promise<JsonRpcMessage> {
            const id = nextId++;
            return new Promise((resolve) => {
                answers.set(id, resolve);
                child.stdin.write(encodeMessage({ jsonrpc: "2.0", id, method, params }));
            });
        },
        notify(method: string, params?: unknown): void {
            child.stdin.write(encodeMessage({ jsonrpc: "2.0", method, params }));
        },
        exited: new Promise<number | null>((resolve) => child.on("exit", resolve))
    };
}

describe("server.ts", () => {
    it("answers initialize and hover over standard input and output, and exits cleanly", async () => {
        const app = join(root, "App");
        mkdirSync(join(app, "config", "texts"), { recursive: true });
        writeFileSync(join(app, "config", "texts", "resource.nb.json"), JSON.stringify({ resources: [{ id: "resource.title", value: "Tittel" }] }));
        const layout = '{ "resourceBindings": { "title": "resource.title" } }';
        const uri = pathToFileURL(join(app, "ui", "layouts", "Page.json")).href;

        const server = startServer();
        const initialized = await server.request("initialize", {
            clientInfo: { name: "test" },
            capabilities: {},
            initializationOptions: { updateCheck: false }
        });
        assert.equal((initialized.result as { capabilities: { hoverProvider: boolean } }).capabilities.hoverProvider, true);
        server.notify("initialized", {});
        server.notify("textDocument/didOpen", { textDocument: { uri, languageId: "json", version: 1, text: layout } });
        const hovered = await server.request("textDocument/hover", {
            textDocument: { uri },
            position: { line: 0, character: layout.indexOf("resource.title") + 2 }
        });
        assert.match((hovered.result as { contents: { value: string } }).contents.value, /\| Bokmål \| Tittel \| App \|/);

        assert.equal((await server.request("shutdown")).result, null);
        server.notify("exit");
        assert.equal(await server.exited, 0);
        assert.match(server.stderr(), /started, Node v\d+/);
        assert.match(server.stderr(), /initialize from test/);
    });

    it("exits when the editor closes the pipe without saying exit, with code 1", async () => {
        const server = startServer();
        server.child.stdin.end();
        assert.equal(await server.exited, 1);
        assert.equal(server.stdoutBytes(), 0, "nothing but messages may be written to standard output");
    });
});
