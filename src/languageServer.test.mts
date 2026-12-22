import { after, before, describe, it } from "node:test";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";

import { LayoutLanguageServer, offsetAt, positionAt } from "./languageServer.ts";
import {
    copiedEntryMessage,
    duplicateMessage,
    missingMessage,
    nearMatchMessage,
    packageVersionMessage,
    removeAllCopiesTitle,
    removeCopyTitle,
    unknownPathMessage,
    untranslatedMessage,
    unusedEntryMessage,
    usePackageIdTitle
} from "./presentation.ts";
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
    write(join(app, "wwwroot", "altinn-studio-custom-components", "resourceBindingDefaults.json"), {
        "custom-header-text": { title: "resource.title", emptyFieldText: null, "part.title": "resource.title" }
    });
    write(layoutPath, layoutText);
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("initialize and shutdown", () => {
    it("offers hover, completion, inlay hints, go to definition, rename, quick fixes, diagnostics and whole-document sync, and logs the client", () => {
        const logged: string[] = [];
        const server = new LayoutLanguageServer((line) => logged.push(line));
        const answer = request(server, "initialize", { clientInfo: { name: "Visual Studio", version: "18.0" } });
        assert.deepEqual((answer?.result as { capabilities: unknown }).capabilities, {
            textDocumentSync: { openClose: true, change: 1 },
            hoverProvider: true,
            completionProvider: { triggerCharacters: ['"', "."] },
            inlayHintProvider: true,
            definitionProvider: true,
            referencesProvider: true,
            renameProvider: { prepareProvider: true },
            codeActionProvider: { codeActionKinds: ["quickfix"] },
            diagnosticProvider: { interFileDependencies: true, workspaceDiagnostics: false }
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
        assert.match(result?.contents.value ?? "", /\| Bokmål \| Tittel fra appen<br>Package: Pakkens tittel \| App, replaces v17\.16\.0 \|/);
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

    it("reads a closed resource file from disk again, without the changes that were not saved", () => {
        const server = new LayoutLanguageServer();
        const uri = pathToFileURL(appTexts).href;
        const unsaved = JSON.stringify({ language: "nb", resources: [{ id: "resource.title", value: "Ulagret" }] });
        const shown = () => hover(server, layoutUri, at(layoutText, '"resource.title"'))?.contents.value ?? "";
        server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, text: unsaved, version: 1 } } });
        assert.match(shown(), /Ulagret/);
        server.handle({ jsonrpc: "2.0", method: "textDocument/didClose", params: { textDocument: { uri } } });
        assert.match(shown(), /Tittel fra appen/);
        assert.doesNotMatch(shown(), /Ulagret/);
    });

    it("answers null outside layout files, outside strings, and for unknown ids outside resourceBindings", () => {
        const server = new LayoutLanguageServer();
        const elsewhere = join(app, "ui", "form", "Settings.json");
        write(elsewhere, layoutText);
        assert.equal(hover(server, pathToFileURL(elsewhere).href, at(layoutText, '"resource.title"')), null);
        assert.equal(hover(server, "untitled:Untitled-1", { line: 0, character: 0 }), null);
        assert.equal(hover(server, layoutUri, { line: 0, character: 0 }), null);
        assert.equal(hover(server, layoutUri, at(layoutText, '"Custom"')), null);
        assert.equal(hover(server, layoutUri, at(layoutText, '"resource.unknown.text"')), null, "only resourceBindings ids are reported missing");
        assert.equal(hover(server, pathToFileURL(join(app, "ui", "form", "layouts", "Missing.json")).href, { line: 0, character: 0 }), null);
    });
});

interface CompletionList {
    isIncomplete: boolean;
    items: {
        label: string;
        labelDetails: { description: string };
        filterText: string;
        sortText: string;
        detail?: string;
        documentation?: { kind: string; value: string };
        textEdit: { range: { start: { line: number; character: number }; end: { line: number; character: number } }; newText: string };
    }[];
}

describe("hover on a resourceBindings key", () => {
    it("shows the key's default id and its texts, over the key's whole string", () => {
        const answer = request(new LayoutLanguageServer(), "textDocument/hover", {
            textDocument: { uri: layoutUri },
            position: at(layoutText, '"title": "resource.title"')
        })?.result as { contents: { kind: string; value: string }; range: { start: never; end: never } };
        assert.equal(answer.contents.kind, "markdown");
        assert.match(answer.contents.value, /^\*\*title\*\* in custom-header-text\n\nDefault: "resource\.title"\.\n\nThe layout sets the default id/);
        assert.match(answer.contents.value, /Tittel fra appen/);
        assert.equal(layoutText.slice(offsetAt(layoutText, answer.range.start), offsetAt(layoutText, answer.range.end)), '"title"');
    });

    it("says a key the component does not read has no effect, and leaves textResourceBindings keys alone", () => {
        const server = new LayoutLanguageServer();
        assert.match(hover(server, layoutUri, at(layoutText, '"other"'))?.contents.value ?? "", /does not read this key/);
        const textBindingTitle = layoutText.indexOf('"title"', layoutText.indexOf("textResourceBindings"));
        assert.equal(hover(server, layoutUri, positionAt(layoutText, textBindingTitle + 2)), null);
    });
});

describe("completion", () => {
    it("lists every id inside a text id's string, text first, replacing what is between the quotes", () => {
        const server = new LayoutLanguageServer();
        const list = request(server, "textDocument/completion", { textDocument: { uri: layoutUri }, position: at(layoutText, '"resource.title"', 3) })
            ?.result as CompletionList;
        assert.equal(list.isIncomplete, false);
        const title = list.items.find((item) => item.labelDetails.description === "resource.title");
        assert.equal(title?.label, "Tittel fra appen");
        assert.equal(title?.filterText, "resource.title Tittel fra appen");
        assert.equal(title?.sortText, "resource.title");
        assert.equal(title?.detail, "Bokmål: From the app, replaces the package 17.16.0");
        assert.match(title?.documentation?.value ?? "", /\| Bokmål \| Tittel fra appen<br>Package: Pakkens tittel \|/);
        assert.equal(title?.textEdit.newText, "resource.title");
        const { start, end } = title?.textEdit.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
        assert.equal(layoutText.slice(offsetAt(layoutText, start), offsetAt(layoutText, end)), "resource.title");
    });

    it("uses the preview language the client asks for", () => {
        write(join(app, "config", "texts", "resource.en.json"), {
            language: "en",
            resources: [{ id: "resource.title", value: "Title from the app" }]
        });
        try {
            const server = new LayoutLanguageServer();
            request(server, "initialize", { initializationOptions: { previewLanguage: "en" } });
            const list = request(server, "textDocument/completion", {
                textDocument: { uri: layoutUri },
                position: at(layoutText, '"resource.title"')
            })?.result as CompletionList;
            assert.equal(list.items.find((item) => item.sortText === "resource.title")?.label, "Title from the app");
        } finally {
            rmSync(join(app, "config", "texts", "resource.en.json"));
        }
    });

    it("answers null outside text ids and outside layout files", () => {
        const server = new LayoutLanguageServer();
        const complete = (uri: string, position: { line: number; character: number }) =>
            request(server, "textDocument/completion", { textDocument: { uri }, position })?.result;
        assert.equal(complete(layoutUri, at(layoutText, '"custom-header-text"')), null);
        const elsewhere = join(app, "ui", "form", "Settings.json");
        write(elsewhere, layoutText);
        assert.equal(complete(pathToFileURL(elsewhere).href, at(layoutText, '"resource.title"')), null);
    });
});

describe("go to definition", () => {
    type Location = { uri: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } };
    const definition = (server: LayoutLanguageServer, uri: string, quoted: string, text = layoutText): Location[] =>
        request(server, "textDocument/definition", { textDocument: { uri }, position: at(text, quoted) })?.result as Location[];
    const covered = (location: Location): string => {
        const text = readFileSync(fileURLToPath(location.uri), "utf8");
        return text.slice(offsetAt(text, location.range.start), offsetAt(text, location.range.end));
    };

    it("points at the id in its entry in the app's resource file, over the quoted id", () => {
        const locations = definition(new LayoutLanguageServer(), layoutUri, '"resource.title"');
        assert.equal(locations.length, 1);
        assert.equal(fileURLToPath(locations[0]!.uri), appTexts);
        assert.equal(covered(locations[0]!), '"resource.title"');
    });

    it("leads to the package's file for a language only the package has, the preview language first", () => {
        const packageNn = join(app, "wwwroot", "altinn-studio-custom-components", "resource.nn.json");
        const appNn = join(app, "config", "texts", "resource.nn.json");
        write(packageNn, { language: "nn", resources: [{ id: "resource.title", value: "Pakkas tittel" }] });
        write(appNn, { language: "nn", resources: [] });
        try {
            const server = new LayoutLanguageServer();
            request(server, "initialize", { initializationOptions: { previewLanguage: "nn" } });
            const locations = definition(server, layoutUri, '"resource.title"');
            assert.deepEqual(
                locations.map((location) => fileURLToPath(location.uri)),
                [packageNn, appTexts]
            );
            assert.equal(covered(locations[0]!), '"resource.title"');
        } finally {
            rmSync(packageNn);
            rmSync(appNn);
        }
    });

    it("answers no locations for an unknown id, a key, or a file that is not a layout, and logs only the file name", () => {
        const logged: string[] = [];
        const server = new LayoutLanguageServer((line) => logged.push(line));
        assert.deepEqual(definition(server, layoutUri, '"resource.unknown"'), []);
        assert.deepEqual(definition(server, layoutUri, '"title": "resource.title"'), []);
        assert.deepEqual(definition(server, pathToFileURL(appTexts).href, '"resource.title"', readFileSync(appTexts, "utf8")), []);
        assert.deepEqual(logged.slice(0, 2), ["definition in Page.json: 0 entries", "definition in Page.json: 0 entries"]);
        definition(server, layoutUri, '"resource.title"');
        assert.equal(logged.at(-1), "definition in Page.json: 1 entry");
    });
});

describe("completion in dataModelBindings", () => {
    it("lists the layout set's model paths with their types, replacing what is between the quotes", () => {
        write(join(app, "ui", "layout-sets.json"), { sets: [{ id: "form", dataType: "Main" }] });
        write(join(app, "models", "Main.schema.json"), { properties: { skjema: { properties: { navn: { type: "string" } } } } });
        write(join(app, "models", "Other.schema.json"), {});
        try {
            const text = JSON.stringify({ tagName: "custom-x", dataModelBindings: { simpleBinding: "skj", data: { dataType: "Ot" } } });
            const uri = pathToFileURL(join(app, "ui", "form", "layouts", "Bound.json")).href;
            const logged: string[] = [];
            const server = new LayoutLanguageServer((line) => logged.push(line));
            server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, text, version: 1 } } });
            type Item = {
                label: string;
                labelDetails: { description: string };
                kind: number;
                sortText: string;
                filterText: string;
                textEdit: { range: { start: never; end: never }; newText: string };
            };
            const complete = (quoted: string) =>
                (request(server, "textDocument/completion", { textDocument: { uri }, position: at(text, quoted) })?.result as { items: Item[] })
                    .items;

            const paths = complete('"skj"');
            assert.deepEqual(
                paths.map((item) => [item.label, item.labelDetails.description, item.kind, item.sortText, item.filterText, item.textEdit.newText]),
                [
                    ["skjema", "object", 5, "0", "skjema", "skjema"],
                    ["skjema.navn", "string", 5, "1", "skjema.navn", "skjema.navn"]
                ]
            );
            const { start, end } = paths[0]!.textEdit.range;
            assert.equal(text.slice(offsetAt(text, start), offsetAt(text, end)), "skj");
            assert.deepEqual(
                complete('"Ot"').map((item) => item.label),
                ["Main", "Other"]
            );
            assert.equal(logged.at(-1), "completion in Bound.json: 2 rows");
        } finally {
            rmSync(join(app, "ui", "layout-sets.json"));
            rmSync(join(app, "models"), { recursive: true });
        }
    });
});

describe("unknown dataModelBindings paths", () => {
    it("warns on a path the layout set's model does not have", () => {
        write(join(app, "ui", "layout-sets.json"), { sets: [{ id: "form", dataType: "Main" }] });
        write(join(app, "models", "Main.schema.json"), { properties: { skjema: { properties: { navn: { type: "string" } } } } });
        try {
            const text = JSON.stringify({
                data: { layout: [{ id: "a", dataModelBindings: { simpleBinding: "skjema.ukjent", known: "skjema.navn" } }] }
            });
            const uri = pathToFileURL(join(app, "ui", "form", "layouts", "Bound.json")).href;
            const server = new LayoutLanguageServer();
            server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, text, version: 1 } } });
            const report = request(server, "textDocument/diagnostic", { textDocument: { uri } })?.result as {
                items: { range: { start: never; end: never }; severity: number; message: string }[];
            };
            assert.deepEqual(
                report.items.map((item) => [item.severity, item.message]),
                [[2, unknownPathMessage("skjema.ukjent", "Main")]]
            );
            assert.equal(text.slice(offsetAt(text, report.items[0]!.range.start), offsetAt(text, report.items[0]!.range.end)), '"skjema.ukjent"');
        } finally {
            rmSync(join(app, "ui", "layout-sets.json"));
            rmSync(join(app, "models"), { recursive: true });
        }
    });
});

describe("hover in the app's resource files", () => {
    it("shows an entry's texts and the layouts that name it, as Markdown and for Visual Studio", () => {
        const server = new LayoutLanguageServer();
        const uri = pathToFileURL(appTexts).href;
        const text = readFileSync(appTexts, "utf8");
        const position = at(text, '"resource.title"');
        const hovered = request(server, "textDocument/hover", { textDocument: { uri }, position })?.result as {
            contents: { value: string };
            range: { start: never; end: never };
        };
        assert.match(hovered.contents.value, /^\*\*resource\.title\*\*\n\n\| Language \| Text \| Source \|/);
        assert.match(hovered.contents.value, /\n\nNamed in 1 layout: Page\.json \(form\)\.$/);
        assert.equal(text.slice(offsetAt(text, hovered.range.start), offsetAt(text, hovered.range.end)), '"resource.title"');

        const info = request(server, "altinn/textInfo", { textDocument: { uri }, position })?.result as {
            id: string;
            rows: unknown[];
            message: string;
        };
        assert.equal(info.id, "resource.title");
        assert.equal(info.rows.length, 1);
        assert.equal(info.message, "Named in 1 layout: Page.json (form).");

        assert.equal(request(server, "textDocument/hover", { textDocument: { uri }, position: at(text, '"Tittel fra appen"') })?.result, null);
    });
});

describe("references", () => {
    type Location = { uri: string; range: { start: never; end: never } };

    /** The file names and quoted strings of the locations. */
    function places(locations: Location[]): string[] {
        return locations.map((location) => {
            const path = fileURLToPath(location.uri);
            const text = readFileSync(path, "utf8");
            return `${basename(path)} ${text.slice(offsetAt(text, location.range.start), offsetAt(text, location.range.end))}`;
        });
    }

    it("lists every use in the app's layouts, from a layout and from the app's resource file, with the entries when asked", () => {
        const original = readFileSync(appTexts, "utf8");
        const second = join(app, "ui", "pdf", "layouts", "Second.json");
        write(appTexts, { language: "nb", resources: [{ id: "resource.title", value: "Tittel fra appen" }] });
        write(second, { data: { layout: [{ id: "b", type: "Paragraph", textResourceBindings: { title: "resource.title" } }] } });
        try {
            const server = new LayoutLanguageServer();
            const fromLayout = (includeDeclaration: boolean) =>
                request(server, "textDocument/references", {
                    textDocument: { uri: layoutUri },
                    position: at(layoutText, '"resource.title"'),
                    context: { includeDeclaration }
                })?.result as Location[];
            assert.deepEqual(places(fromLayout(false)), ['Page.json "resource.title"', 'Second.json "resource.title"']);
            // The entries come first, as go to definition lists them: the file each language's text is taken from, here the
            // app's, since it replaces the package's.
            assert.deepEqual(places(fromLayout(true)), [
                'resource.nb.json "resource.title"',
                'Page.json "resource.title"',
                'Second.json "resource.title"'
            ]);
            assert.equal(fileURLToPath(fromLayout(true)[0]!.uri), appTexts);

            const resourceText = readFileSync(appTexts, "utf8");
            const fromResourceFile = request(server, "textDocument/references", {
                textDocument: { uri: pathToFileURL(appTexts).href },
                position: at(resourceText, '"resource.title"'),
                context: { includeDeclaration: false }
            })?.result as Location[];
            assert.deepEqual(places(fromResourceFile), ['Page.json "resource.title"', 'Second.json "resource.title"']);
        } finally {
            write(appTexts, original);
            rmSync(join(app, "ui", "pdf"), { recursive: true });
        }
    });

    it("lists the uses of an unknown id, and nothing away from an id", () => {
        const server = new LayoutLanguageServer();
        const references = (quoted: string) =>
            request(server, "textDocument/references", {
                textDocument: { uri: layoutUri },
                position: at(layoutText, quoted),
                context: { includeDeclaration: true }
            })?.result as Location[];
        assert.deepEqual(places(references('"resource.unknown"')), ['Page.json "resource.unknown"']);
        assert.deepEqual(references('"custom-header-text"'), []);
    });
});

describe("rename", () => {
    it("prepares a rename of an app-only id between its quotes, and renames it in every layout and resource file", () => {
        const original = readFileSync(appTexts, "utf8");
        const second = join(app, "ui", "pdf", "layouts", "Second.json");
        const optionList = join(app, "options", "choices.json");
        write(appTexts, {
            language: "nb",
            resources: [
                { id: "resource.title", value: "Tittel fra appen" },
                { id: "app.own", value: "Egen" }
            ]
        });
        write(second, { data: { layout: [{ id: "b", type: "Paragraph", textResourceBindings: { title: "app.own" } }] } });
        try {
            const text = JSON.stringify({ tagName: "custom-header-text", resourceBindings: { title: "app.own" } });
            const uri = pathToFileURL(join(app, "ui", "form", "layouts", "Own.json")).href;
            write(optionList, [{ value: "1", label: "app.own" }]);
            const logged: string[] = [];
            const server = new LayoutLanguageServer((line) => logged.push(line));
            server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, text, version: 1 } } });

            const prepared = request(server, "textDocument/prepareRename", { textDocument: { uri }, position: at(text, '"app.own"') })?.result as {
                range: { start: never; end: never };
                placeholder: string;
            };
            assert.equal(prepared.placeholder, "app.own");
            assert.equal(text.slice(offsetAt(text, prepared.range.start), offsetAt(text, prepared.range.end)), "app.own");

            const answer = request(server, "textDocument/rename", { textDocument: { uri }, position: at(text, '"app.own"'), newName: "app.renamed" })
                ?.result as { changes: Record<string, { range: { start: never; end: never }; newText: string }[]> };
            const changed = Object.keys(answer.changes).map((key) => basename(fileURLToPath(key)));
            assert.deepEqual(changed.sort(), ["Own.json", "Second.json", "choices.json", "resource.nb.json"]);
            const [edit] = answer.changes[uri]!;
            assert.equal(edit?.newText, '"app.renamed"');
            assert.equal(text.slice(offsetAt(text, edit!.range.start), offsetAt(text, edit!.range.end)), '"app.own"');
            assert.equal(logged.at(-1), "rename in Own.json: 4 files");
        } finally {
            write(appTexts, original);
            rmSync(join(app, "ui", "pdf"), { recursive: true });
            rmSync(join(app, "options"), { recursive: true });
        }
    });

    it("renames in a file that starts with a byte order mark, at the positions the editor shows", () => {
        const original = readFileSync(appTexts, "utf8");
        const json = '{ "language": "nb", "resources": [{ "id": "app.own", "value": "Egen" }] }';
        write(appTexts, `\uFEFF${json}`);
        try {
            const text = JSON.stringify({ tagName: "custom-header-text", resourceBindings: { title: "app.own" } });
            const uri = pathToFileURL(join(app, "ui", "form", "layouts", "Own.json")).href;
            const server = new LayoutLanguageServer();
            server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, text, version: 1 } } });
            const answer = request(server, "textDocument/rename", { textDocument: { uri }, position: at(text, '"app.own"'), newName: "app.renamed" });
            assert.equal(answer?.error, undefined);
            const { changes } = answer?.result as { changes: Record<string, { range: { start: never; end: never } }[]> };
            const [edit] = changes[pathToFileURL(appTexts).href]!;
            assert.equal(json.slice(offsetAt(json, edit!.range.start), offsetAt(json, edit!.range.end)), '"app.own"');
        } finally {
            write(appTexts, original);
        }
    });

    it("refuses a package id, a taken id and a string that is not a text id, with the reason", () => {
        const server = new LayoutLanguageServer();
        const prepare = (quoted: string) =>
            request(server, "textDocument/prepareRename", { textDocument: { uri: layoutUri }, position: at(layoutText, quoted) })?.error;
        const refused = prepare('"resource.title"');
        assert.equal(refused?.code, -32803);
        assert.match(refused?.message ?? "", /^"resource\.title" is in the components package/);
        assert.deepEqual(prepare('"custom-header-text"'), { code: -32803, message: "Only a text id can be renamed here." });
        const typing = '{ "tagName": "custom-header-text", "resourceBindings": { "title": "resource.tit\n';
        const typingUri = pathToFileURL(join(app, "ui", "form", "layouts", "Typing.json")).href;
        server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri: typingUri, text: typing, version: 1 } } });
        assert.deepEqual(
            request(server, "textDocument/prepareRename", { textDocument: { uri: typingUri }, position: at(typing, '"resource.tit') })?.error,
            { code: -32803, message: "Only a text id can be renamed here." }
        );
        const renamed = request(server, "textDocument/rename", {
            textDocument: { uri: layoutUri },
            position: at(layoutText, '"resource.title"'),
            newName: "x.y"
        });
        assert.equal(renamed?.error?.code, -32803);
    });
});

describe("inlay hints", () => {
    interface Hint {
        position: { line: number; character: number };
        label: string;
        paddingLeft: boolean;
        tooltip: { kind: string; value: string };
    }

    it("shows the text after each known id, at its closing quote, with the hover's table as tooltip", () => {
        const hints = request(new LayoutLanguageServer(), "textDocument/inlayHint", { textDocument: { uri: layoutUri } })?.result as Hint[];
        assert.equal(hints.length, 1, "only resource.title is known");
        assert.equal(hints[0]?.label, "Tittel fra appen");
        assert.equal(hints[0]?.paddingLeft, true);
        assert.equal(
            offsetAt(layoutText, hints[0]?.position ?? { line: 0, character: 0 }),
            layoutText.indexOf('"resource.title"') + '"resource.title"'.length
        );
        assert.match(
            hints[0]?.tooltip.value ?? "",
            /\| Bokmål \| Tittel fra appen<br>Package: Pakkens tittel \|[\s\S]*Shown: nb, from the app, replaces/
        );
    });

    it("leaves out ids outside the range, and follows the length and on or off options", () => {
        const range = { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } };
        assert.deepEqual(request(new LayoutLanguageServer(), "textDocument/inlayHint", { textDocument: { uri: layoutUri }, range })?.result, []);

        const short = new LayoutLanguageServer();
        request(short, "initialize", { initializationOptions: { inlinePreviewMaxLength: 10 } });
        assert.equal((request(short, "textDocument/inlayHint", { textDocument: { uri: layoutUri } })?.result as Hint[])[0]?.label, "Tittel fr…");

        const off = new LayoutLanguageServer();
        request(off, "initialize", { initializationOptions: { inlinePreviewEnabled: false } });
        assert.deepEqual(request(off, "textDocument/inlayHint", { textDocument: { uri: layoutUri } })?.result, []);
    });
});

describe("diagnostics", () => {
    interface Report {
        kind: string;
        items: {
            range: { start: { line: number; character: number }; end: { line: number; character: number } };
            severity: number;
            source: string;
            message: string;
        }[];
    }

    it("warns on each unknown id in resourceBindings, over the whole string", () => {
        const report = request(new LayoutLanguageServer(), "textDocument/diagnostic", { textDocument: { uri: layoutUri } })?.result as Report;
        assert.equal(report.kind, "full");
        assert.equal(report.items.length, 1, "resource.unknown.text is in textResourceBindings, which is not checked");
        const [item] = report.items;
        assert.equal(item?.severity, 2);
        assert.equal(item?.source, "Altinn Custom Components");
        assert.equal(item?.message, missingMessage("resource.unknown"));
        const { start, end } = item?.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
        assert.equal(layoutText.slice(offsetAt(layoutText, start), offsetAt(layoutText, end)), '"resource.unknown"');
    });

    it("hints at a known id without a text in one of the app's languages, with severity 4", () => {
        const appNn = join(app, "config", "texts", "resource.nn.json");
        write(appNn, { language: "nn", resources: [] });
        try {
            const report = request(new LayoutLanguageServer(), "textDocument/diagnostic", { textDocument: { uri: layoutUri } })?.result as Report;
            const hints = report.items.filter((item) => item.severity === 4);
            assert.deepEqual(
                hints.map((item) => item.message),
                [untranslatedMessage("resource.title", ["nn"])]
            );
            assert.equal(hints[0]?.source, "Altinn Custom Components");
            const { start, end } = hints[0]!.range;
            assert.equal(layoutText.slice(offsetAt(layoutText, start), offsetAt(layoutText, end)), '"resource.title"');
        } finally {
            rmSync(appNn);
        }
    });

    it("gives no warnings outside layouts, or when turned off", () => {
        const elsewhere = join(app, "ui", "form", "Settings.json");
        write(elsewhere, layoutText);
        assert.deepEqual(
            request(new LayoutLanguageServer(), "textDocument/diagnostic", { textDocument: { uri: pathToFileURL(elsewhere).href } })?.result,
            {
                kind: "full",
                items: []
            }
        );
        const off = new LayoutLanguageServer();
        request(off, "initialize", { initializationOptions: { diagnosticsEnabled: false } });
        assert.deepEqual((request(off, "textDocument/diagnostic", { textDocument: { uri: layoutUri } })?.result as Report).items, []);
    });
});

describe("unused entries in the app's resource file", () => {
    it("fades each entry nothing uses, with the package's rules, and none without them", () => {
        const original = readFileSync(appTexts, "utf8");
        const rules = join(app, "wwwroot", "altinn-studio-custom-components", "textUsageRules.json");
        write(rules, { answeredByAltinn: ["appName"], formDataResourceIdPatterns: {} });
        write(appTexts, {
            language: "nb",
            resources: [
                { id: "app.unused", value: "Ubrukt" },
                { id: "appName", value: "Appens navn" }
            ]
        });
        try {
            const text = readFileSync(appTexts, "utf8");
            const uri = pathToFileURL(appTexts).href;
            type Item = { range: { start: never; end: never }; severity: number; message: string; tags?: number[] };
            const items = () =>
                (request(new LayoutLanguageServer(), "textDocument/diagnostic", { textDocument: { uri } })?.result as { items: Item[] }).items;
            const found = items();
            assert.deepEqual(
                found.map((item) => [item.severity, item.message, item.tags]),
                [[4, unusedEntryMessage("app.unused"), [1]]]
            );
            assert.equal(text.slice(offsetAt(text, found[0]!.range.start), offsetAt(text, found[0]!.range.end)), '"app.unused"');
            rmSync(rules);
            assert.deepEqual(items(), []);
        } finally {
            rmSync(rules, { force: true });
            writeFileSync(appTexts, original);
        }
    });
});

describe("copies of package texts in the app's resource file", () => {
    it("hints at each copied entry, and offers removing it or every copy, as edits that keep the file valid", () => {
        const original = readFileSync(appTexts, "utf8");
        const packageNb = join(app, "wwwroot", "altinn-studio-custom-components", "resource.nb.json");
        const originalPackage = readFileSync(packageNb, "utf8");
        write(packageNb, {
            language: "nb",
            resources: [
                { id: "resource.title", value: "Pakkens tittel" },
                { id: "resource.other", value: "Annen" }
            ]
        });
        write(appTexts, {
            language: "nb",
            resources: [
                { id: "resource.title", value: "Pakkens tittel" },
                { id: "app.own", value: "Egen" },
                { id: "resource.other", value: "Annen" }
            ]
        });
        try {
            const text = readFileSync(appTexts, "utf8");
            const uri = pathToFileURL(appTexts).href;
            const server = new LayoutLanguageServer();
            const report = request(server, "textDocument/diagnostic", { textDocument: { uri } })?.result as {
                items: { range: { start: never; end: never }; severity: number; source: string; message: string }[];
            };
            assert.deepEqual(
                report.items.map((item) => [item.severity, item.source, item.message]),
                [
                    [4, "Altinn Custom Components", copiedEntryMessage("resource.title", "nb")],
                    [4, "Altinn Custom Components", copiedEntryMessage("resource.other", "nb")]
                ]
            );
            assert.equal(text.slice(offsetAt(text, report.items[0]!.range.start), offsetAt(text, report.items[0]!.range.end)), '"resource.title"');

            type Action = {
                title: string;
                kind: string;
                isPreferred: boolean;
                edit: { changes: Record<string, { range: { start: never; end: never }; newText: string }[]> };
            };
            const actionsAt = (quoted: string) =>
                request(server, "textDocument/codeAction", {
                    textDocument: { uri },
                    range: { start: at(text, quoted), end: at(text, quoted) },
                    context: { diagnostics: [] }
                })?.result as Action[];
            const apply = (edits: { range: { start: never; end: never }; newText: string }[]) =>
                edits
                    .map((edit) => ({ from: offsetAt(text, edit.range.start), to: offsetAt(text, edit.range.end), newText: edit.newText }))
                    .sort((a, b) => b.from - a.from)
                    .reduce((result, edit) => result.slice(0, edit.from) + edit.newText + result.slice(edit.to), text);
            const ids = (result: string) => (JSON.parse(result) as { resources: { id: string }[] }).resources.map((entry) => entry.id);

            const actions = actionsAt('"resource.title"');
            assert.deepEqual(
                actions.map((action) => [action.title, action.kind, action.isPreferred]),
                [
                    [removeCopyTitle("resource.title"), "quickfix", true],
                    [removeAllCopiesTitle(2), "quickfix", false]
                ]
            );
            assert.deepEqual(ids(apply(actions[0]!.edit.changes[uri]!)), ["app.own", "resource.other"]);
            assert.deepEqual(ids(apply(actions[1]!.edit.changes[uri]!)), ["app.own"]);
            assert.deepEqual(actionsAt('"app.own"'), []);
            write(appTexts, {
                language: "nb",
                resources: [
                    { id: "resource.title", value: "Pakkens tittel" },
                    { id: "app.own", value: "Egen" }
                ]
            });
            const single = readFileSync(appTexts, "utf8");
            const onlyOne = request(server, "textDocument/codeAction", {
                textDocument: { uri },
                range: { start: at(single, '"resource.title"'), end: at(single, '"resource.title"') }
            })?.result as Action[];
            assert.deepEqual(
                onlyOne.map((action) => action.title),
                [removeCopyTitle("resource.title")]
            );
            assert.deepEqual(
                request(server, "textDocument/codeAction", {
                    textDocument: { uri: layoutUri },
                    range: { start: at(layoutText, '"resource.title"'), end: at(layoutText, '"resource.title"') }
                })?.result,
                []
            );

            const off = new LayoutLanguageServer();
            request(off, "initialize", { initializationOptions: { diagnosticsEnabled: false } });
            assert.deepEqual((request(off, "textDocument/diagnostic", { textDocument: { uri } })?.result as { items: unknown[] }).items, []);
        } finally {
            write(appTexts, original);
            write(packageNb, originalPackage);
        }
    });
});

describe("app texts the package has under another id", () => {
    it("hints in the resource file and the layout, and offers switching every file to the package id", () => {
        const original = readFileSync(appTexts, "utf8");
        const rules = join(app, "wwwroot", "altinn-studio-custom-components", "textUsageRules.json");
        write(rules, { answeredByAltinn: [], formDataResourceIdPatterns: {} });
        write(appTexts, {
            language: "nb",
            resources: [
                { id: "app.title", value: "Pakkens tittel" },
                { id: "app.own", value: "Egen" }
            ]
        });
        // app.own is named too, so it is not hinted as unused.
        const pageText = layoutText.replace('"resource.unknown.text"', '"app.title"').replace('"resource.unknown"', '"app.own"');
        const footer = join(app, "ui", "footer.json");
        write(layoutPath, pageText);
        try {
            const text = readFileSync(appTexts, "utf8");
            const uri = pathToFileURL(appTexts).href;
            const server = new LayoutLanguageServer();
            const message = duplicateMessage("app.title", ["resource.title"], false);
            const messages = (target: string) =>
                (request(server, "textDocument/diagnostic", { textDocument: { uri: target } })?.result as { items: { message: string }[] }).items.map(
                    (item) => item.message
                );
            assert.deepEqual(messages(uri), [message]);
            assert.ok(messages(layoutUri).includes(message));

            type Edit = { range: { start: never; end: never }; newText: string };
            type Action = { title: string; kind: string; isPreferred: boolean; edit: { changes: Record<string, Edit[]> } };
            const actionsAt = (target: string, source: string, quoted: string) =>
                request(server, "textDocument/codeAction", {
                    textDocument: { uri: target },
                    range: { start: at(source, quoted), end: at(source, quoted) },
                    context: { diagnostics: [] }
                })?.result as Action[];
            const apply = (source: string, edits: Edit[]) =>
                edits
                    .map((edit) => ({ from: offsetAt(source, edit.range.start), to: offsetAt(source, edit.range.end), newText: edit.newText }))
                    .sort((a, b) => b.from - a.from)
                    .reduce((result, edit) => result.slice(0, edit.from) + edit.newText + result.slice(edit.to), source);
            for (const actions of [actionsAt(uri, text, '"app.title"'), actionsAt(layoutUri, pageText, '"app.title"')]) {
                assert.deepEqual(
                    actions.map((action) => [action.title, action.kind, action.isPreferred]),
                    [[usePackageIdTitle("app.title", "resource.title"), "quickfix", true]]
                );
                const { changes } = actions[0]!.edit;
                assert.deepEqual(Object.keys(changes).sort(), [layoutUri, uri].sort());
                assert.equal(apply(pageText, changes[layoutUri]!), pageText.replace('"app.title"', '"resource.title"'));
                assert.deepEqual(
                    (JSON.parse(apply(text, changes[uri]!)) as { resources: { id: string }[] }).resources.map((entry) => entry.id),
                    ["app.own"]
                );
            }
            assert.deepEqual(actionsAt(uri, text, '"app.own"'), []);

            // The footer is not changed by the fix, so an id it names keeps the hint, with a word on it, and gets no fix.
            write(footer, { footer: [{ type: "Text", title: "app.title" }] });
            assert.deepEqual(messages(uri), [duplicateMessage("app.title", ["resource.title"], true)]);
            assert.deepEqual(actionsAt(uri, text, '"app.title"'), []);
        } finally {
            rmSync(rules, { force: true });
            rmSync(footer, { force: true });
            write(appTexts, original);
            write(layoutPath, layoutText);
        }
    });
});

describe("app texts close to a package text", () => {
    it("hints at an entry whose text is close to one the package has under another id", () => {
        const original = readFileSync(appTexts, "utf8");
        write(appTexts, { language: "nb", resources: [{ id: "app.near", value: "Pakkens  titel" }] });
        const rules = join(app, "wwwroot", "altinn-studio-custom-components", "textUsageRules.json");
        try {
            const uri = pathToFileURL(appTexts).href;
            const items = (
                request(new LayoutLanguageServer(), "textDocument/diagnostic", { textDocument: { uri } })?.result as {
                    items: { severity: number; message: string }[];
                }
            ).items;
            assert.deepEqual(
                items.map((item) => [item.severity, item.message]),
                [[4, nearMatchMessage("app.near", "nb", [{ packageId: "resource.title", text: "Pakkens tittel" }])]]
            );
            // An id Altinn reads itself cannot be switched, so it gets no hint; it is not unused either.
            write(rules, { answeredByAltinn: ["app.near"], formDataResourceIdPatterns: {} });
            const ruled = (request(new LayoutLanguageServer(), "textDocument/diagnostic", { textDocument: { uri } })?.result as { items: unknown[] })
                .items;
            assert.deepEqual(ruled, []);
        } finally {
            rmSync(rules, { force: true });
            write(appTexts, original);
        }
    });
});

describe("hover on a component's tagName", () => {
    it("answers hover as Markdown and altinn/textInfo as lines, from the package's files", () => {
        const keysFile = join(app, "wwwroot", "altinn-studio-custom-components", "dataModelBindingKeys.json");
        write(keysFile, { "custom-header-text": { expected: ["data"], deprecated: {} } });
        try {
            const position = at(layoutText, '"custom-header-text"');
            const hover = request(new LayoutLanguageServer(), "textDocument/hover", { textDocument: { uri: layoutUri }, position })?.result as {
                contents: { kind: string; value: string };
                range: { start: never; end: never };
            };
            assert.equal(hover.contents.kind, "markdown");
            assert.match(hover.contents.value, /^\*\*custom-header-text\*\*\n\nData model bindings:\n\n- Required: data\n\n/);
            assert.match(
                hover.contents.value,
                /- title: "resource\.title", Tittel fra appen\n- emptyFieldText: no default\n- part\.title: "resource\.title"/
            );
            assert.equal(layoutText.slice(offsetAt(layoutText, hover.range.start), offsetAt(layoutText, hover.range.end)), '"custom-header-text"');
            const info = request(new LayoutLanguageServer(), "altinn/textInfo", { textDocument: { uri: layoutUri }, position })?.result as {
                id: string;
                rows: unknown[];
                message: string;
            };
            assert.equal(info.id, "custom-header-text");
            assert.deepEqual(info.rows, []);
            assert.equal(info.message.split("\n")[1], "  Required: data");
            assert.match(
                info.message,
                /\nDocumentation and example: https:\/\/arkitektum\.github\.io\/altinn-studio-custom-components-docs\/#component-custom-header-text$/
            );
        } finally {
            rmSync(keysFile, { force: true });
        }
    });
});

describe("outdated components package", () => {
    it("hints on the version in the app's package.json, and asks the editor to pull again when npm answers", async () => {
        const packageJson = join(app, "package.json");
        const text = JSON.stringify({ dependencies: { "@arkitektum/altinn-studio-custom-components": "17.0.0" } }, null, 4);
        write(packageJson, text);
        try {
            const uri = pathToFileURL(packageJson).href;
            const sent: JsonRpcMessage[] = [];
            let lookups = 0;
            const server = new LayoutLanguageServer(() => undefined, {
                send: (message) => void sent.push(message),
                latestPackageVersion: async () => (lookups++, "17.18.6")
            });
            request(server, "initialize", { capabilities: { workspace: { diagnostics: { refreshSupport: true } } } });
            type Item = { range: { start: never; end: never }; severity: number; message: string };
            const items = () => (request(server, "textDocument/diagnostic", { textDocument: { uri } })?.result as { items: Item[] }).items;
            assert.deepEqual(items(), []);
            await server.packageVersionSettled();
            assert.deepEqual(
                sent.map((message) => message.method),
                ["workspace/diagnostic/refresh"]
            );
            const found = items();
            // The installed version is the wwwroot copy's, 17.16.0.
            assert.deepEqual(
                found.map((item) => [item.severity, item.message]),
                [[4, packageVersionMessage("17.16.0", "17.18.6")]]
            );
            assert.equal(text.slice(offsetAt(text, found[0]!.range.start), offsetAt(text, found[0]!.range.end)), '"17.0.0"');
            assert.equal(lookups, 1);
            // A package.json outside an App folder is not looked at.
            const outside = join(root, "package.json");
            write(outside, text);
            assert.deepEqual(
                (request(server, "textDocument/diagnostic", { textDocument: { uri: pathToFileURL(outside).href } })?.result as { items: unknown[] })
                    .items,
                []
            );
            rmSync(outside);

            const off = new LayoutLanguageServer(() => undefined, { latestPackageVersion: async () => (lookups++, "17.18.6") });
            request(off, "initialize", { initializationOptions: { packageVersionCheck: false } });
            assert.deepEqual((request(off, "textDocument/diagnostic", { textDocument: { uri } })?.result as { items: unknown[] }).items, []);
            await off.packageVersionSettled();
            assert.equal(lookups, 1, "turned off, it does not look");

            // Without refresh support, nothing is sent; the hint shows on the next pull.
            const quiet: JsonRpcMessage[] = [];
            const plain = new LayoutLanguageServer(() => undefined, {
                send: (message) => void quiet.push(message),
                latestPackageVersion: async () => "17.18.6"
            });
            request(plain, "initialize", {});
            request(plain, "textDocument/diagnostic", { textDocument: { uri } });
            await plain.packageVersionSettled();
            assert.deepEqual(quiet, []);
        } finally {
            rmSync(packageJson, { force: true });
        }
    });
});

describe("altinn/textInfo", () => {
    function textInfo(params: object): unknown {
        return request(new LayoutLanguageServer(), "altinn/textInfo", { textDocument: { uri: layoutUri }, ...params })?.result;
    }

    it("gives the hover's texts as plain rows for a position, with the string's range", () => {
        const answer = textInfo({ position: at(layoutText, '"resource.title"') }) as {
            id: string;
            range: { start: never; end: never };
            rows: unknown[];
        };
        assert.equal(answer.id, "resource.title");
        assert.deepEqual(answer.rows, [
            { language: "Bokmål", text: "Tittel fra appen", packageText: "Pakkens tittel", source: "App, replaces v17.16.0" }
        ]);
        assert.equal(layoutText.slice(offsetAt(layoutText, answer.range.start), offsetAt(layoutText, answer.range.end)), '"resource.title"');
    });

    it("gives the rows for an id by name, for completion details, one per language", () => {
        assert.deepEqual((textInfo({ id: "resource.title" }) as { rows: { text: string }[] }).rows[0]?.text, "Tittel fra appen");
        const english = join(app, "config", "texts", "resource.en.json");
        write(english, { language: "en", resources: [{ id: "resource.title", value: "Title" }] });
        try {
            const rows = (textInfo({ id: "resource.title" }) as { rows: { language: string; text: string }[] }).rows;
            assert.deepEqual(
                rows.map((row) => `${row.language}: ${row.text}`),
                ["Bokmål: Tittel fra appen", "English: Title"]
            );
        } finally {
            rmSync(english);
        }
        assert.equal(textInfo({ id: "resource.nowhere" }), null);
    });

    it("describes a resourceBindings key in its message, with the default's texts as rows", () => {
        const answer = textInfo({ position: at(layoutText, '"title": "resource.title"') }) as {
            id: string;
            message: string;
            rows: { text: string }[];
        };
        assert.equal(answer.id, "title in custom-header-text");
        assert.equal(answer.message, 'Default: "resource.title".\nThe layout sets the default id, so this line can be removed.');
        assert.deepEqual(
            answer.rows.map((row) => row.text),
            ["Tittel fra appen"]
        );
    });

    it("puts each key of a group on its own indented line of the message", () => {
        const server = new LayoutLanguageServer();
        const text = JSON.stringify({ tagName: "custom-header-text", resourceBindings: { part: {} } });
        const uri = pathToFileURL(join(app, "ui", "form", "layouts", "Group.json")).href;
        server.handle({ jsonrpc: "2.0", method: "textDocument/didOpen", params: { textDocument: { uri, text, version: 1 } } });
        const answer = request(server, "altinn/textInfo", { textDocument: { uri }, position: at(text, '"part"') })?.result as { message: string };
        assert.equal(answer.message, 'A group of keys, each with its own default:\n  title: "resource.title", Tittel fra appen');
    });

    it("answers an unknown id in resourceBindings with a message and no rows, and anything else with null", () => {
        const { range, ...rest } = textInfo({ position: at(layoutText, '"resource.unknown"') }) as { range: object };
        assert.ok(range);
        assert.deepEqual(rest, { id: "resource.unknown", rows: [], message: missingMessage("resource.unknown") });
        assert.equal(textInfo({ position: at(layoutText, '"resource.unknown.text"') }), null);
        assert.equal(textInfo({}), null);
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
        assert.equal(request(server, "textDocument/typeDefinition", {})?.error?.code, -32601);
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

// A lost answer would leave the check waiting forever, so this fails instead of hanging.
describe("update check", { timeout: 5000 }, () => {
    const RELEASE = { version: "1.3.0", pageUrl: "https://github.com/example/releases/tag/v1.3.0", assetUrl: "https://example/server.zip" };

    /** A server that looks for updates at once, with what it sent and how often it asked GitHub. */
    function updatingServer(state?: Record<string, unknown>) {
        const folder = mkdtempSync(join(tmpdir(), "update-check-"));
        const statePath = join(folder, "update-check.json");
        if (state) {
            writeFileSync(statePath, JSON.stringify(state));
        }
        const sent: JsonRpcMessage[] = [];
        const calls = { fetched: 0 };
        const server = new LayoutLanguageServer(undefined, {
            send: (message) => void sent.push(message),
            updateCheck: {
                currentVersion: "1.2.0",
                statePath,
                delayMs: 0,
                now: () => 1_000_000_000_000,
                latestRelease: async () => (calls.fetched++, RELEASE)
            }
        });
        const start = (params: Record<string, unknown>): void => {
            request(server, "initialize", params);
            server.handle({ jsonrpc: "2.0", method: "initialized", params: {} });
        };
        /** Waits for the server's next message of its own. */
        const next = async (count: number): Promise<JsonRpcMessage> => {
            for (let i = 0; i < 100 && sent.length < count; i++) {
                await new Promise((resolve) => setTimeout(resolve, 5));
            }
            assert.ok(sent[count - 1], `the server sent ${sent.length} messages, not ${count}`);
            return sent[count - 1]!;
        };
        const answer = (message: JsonRpcMessage, result: unknown): void => void server.handle({ jsonrpc: "2.0", id: message.id, result });
        const cleanup = (): void => rmSync(folder, { recursive: true, force: true });
        return { server, sent, calls, statePath, start, next, answer, cleanup };
    }

    it("offers the release page in Rider and opens it in the browser", async () => {
        const rider = updatingServer();
        try {
            rider.start({ clientInfo: { name: "JetBrains Rider" }, capabilities: { window: { showDocument: { support: true } } } });
            const offer = await rider.next(1);
            assert.equal(offer.method, "window/showMessageRequest");
            assert.deepEqual(offer.params, {
                type: 3,
                message: "Altinn Custom Components 1.3.0 is available. You have 1.2.0.",
                actions: [{ title: "Open release" }, { title: "Skip this version" }]
            });
            rider.answer(offer, { title: "Open release" });
            const open = await rider.next(2);
            assert.equal(open.method, "window/showDocument");
            assert.deepEqual(open.params, { uri: RELEASE.pageUrl, external: true });
            rider.answer(open, { success: true });
            await rider.server.updateCheckDone;
            assert.equal(typeof JSON.parse(readFileSync(rider.statePath, "utf8"))["updateCheck.lastCheck"], "number");
        } finally {
            rider.cleanup();
        }
    });

    it("gives the address in a message when the editor cannot open it", async () => {
        const plain = updatingServer();
        try {
            plain.start({ clientInfo: { name: "Other" }, capabilities: {} });
            plain.answer(await plain.next(1), { title: "Open release" });
            const message = await plain.next(2);
            assert.equal(message.method, "window/showMessage");
            assert.equal(message.id, undefined);
            assert.match((message.params as { message: string }).message, /Download it from https:\/\/github\.com\/example\/releases\/tag\/v1\.3\.0/);
        } finally {
            plain.cleanup();
        }
    });

    it("remembers a skipped version in its folder", async () => {
        const skip = updatingServer();
        try {
            skip.start({ capabilities: {} });
            skip.answer(await skip.next(1), { title: "Skip this version" });
            await skip.server.updateCheckDone;
            assert.equal(JSON.parse(readFileSync(skip.statePath, "utf8"))["updateCheck.skippedVersion"], "1.3.0");
            assert.equal(skip.sent.length, 1);
        } finally {
            skip.cleanup();
        }
    });

    it("leaves Visual Studio to its gallery, and can be switched off", async () => {
        for (const params of [
            { clientInfo: { name: "Visual Studio" } },
            { clientInfo: { name: "JetBrains Rider" }, initializationOptions: { updateCheck: false } }
        ]) {
            const quiet = updatingServer();
            try {
                quiet.start(params);
                await new Promise((resolve) => setTimeout(resolve, 20));
                assert.deepEqual([quiet.sent, quiet.calls.fetched, quiet.server.updateCheckDone], [[], 0, undefined]);
            } finally {
                quiet.cleanup();
            }
        }
    });

    it("checks at most once a day", async () => {
        const recent = updatingServer({ "updateCheck.lastCheck": 1_000_000_000_000 - 1000 });
        try {
            recent.start({ capabilities: {} });
            await new Promise((resolve) => setTimeout(resolve, 20));
            assert.deepEqual([recent.sent, recent.calls.fetched], [[], 0]);
        } finally {
            recent.cleanup();
        }
    });

    it("still answers ordinary requests while waiting for an answer of its own", async () => {
        const busy = updatingServer();
        try {
            busy.start({ capabilities: {} });
            await busy.next(1);
            assert.equal(request(busy.server, "shutdown")?.result, null);
        } finally {
            busy.cleanup();
        }
    });
});
