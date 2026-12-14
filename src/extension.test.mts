import { after, before, beforeEach, describe, it } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";

import { FakeDocument, Position, Range, fake } from "./vscode.fake.ts";

// The extension imports "vscode", which only exists inside the editor. Here it is the fake beside this file.
registerHooks({
    resolve(specifier, context, nextResolve) {
        return specifier === "vscode"
            ? { url: new URL("./vscode.fake.ts", import.meta.url).href, shortCircuit: true }
            : nextResolve(specifier, context);
    }
});
const extension = await import("./extension.ts");

const root = mkdtempSync(join(tmpdir(), "extension-"));
const app = join(root, "my-app", "App");
const appTexts = join(app, "config", "texts", "resource.nb.json");
const packageTexts = join(app, "wwwroot", "altinn-studio-custom-components", "resource.nb.json");
const layoutPath = join(app, "ui", "form", "layouts", "DisplayLayout.json");

function write(path: string, content: unknown): void {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, JSON.stringify(content, null, 4));
}

const layoutText = JSON.stringify(
    {
        data: {
            layout: [
                {
                    id: "title",
                    type: "Custom",
                    tagName: "custom-header-text",
                    resourceBindings: { title: "resource.local.title", emptyFieldText: "resource.package.empty", other: "resource.unknown" }
                },
                { id: "header", type: "Header", textResourceBindings: { title: "resource.app.header", description: "general.edit" } }
            ]
        }
    },
    null,
    4
);

/** The position in the layout just inside the given quoted string, plus a distance. */
function at(document: FakeDocument, quoted: string, into = 1): Position {
    const offset = document.getText().indexOf(quoted);
    assert.notEqual(offset, -1, `${quoted} is not in the document`);
    return document.positionAt(offset + into);
}

let layout: FakeDocument;

before(() => {
    write(appTexts, {
        language: "nb",
        resources: [
            { id: "resource.local.title", value: "Tittel fra appen" },
            { id: "resource.app.header", value: "Overskrift" },
            { id: "resource.package.empty", value: "Ikke oppgitt" }
        ]
    });
    write(packageTexts, {
        language: "nb",
        resources: [
            { id: "resource.package.empty", value: "Ikke oppgitt" },
            { id: "resource.package.only", value: "Bare i pakken" }
        ]
    });
    write(join(app, "wwwroot", "altinn-studio-custom-components", "package.json"), { version: "17.15.0" });
});

after(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
    fake.reset();
    layout = new FakeDocument(layoutPath, layoutText);
    fake.documents.push(layout);
    extension.activate({ subscriptions: [] } as never);
});

describe("activate", () => {
    it("registers each provider for layout files only", () => {
        assert.equal(fake.completion.length, 1);
        assert.equal(fake.hover.length, 1);
        assert.equal(fake.inlayHints.length, 1);
        assert.equal(fake.definition.length, 1);
        const selector = fake.completion[0]?.selector;
        assert.deepEqual(selector, { language: "json", scheme: "file", pattern: "**/App/ui/**/layouts/*.json" });
    });
});

describe("completion", () => {
    it("offers every id inside a binding, with its text and source, replacing the whole string", () => {
        const items = fake.completion[0]?.provider.provideCompletionItems(layout, at(layout, '"resource.local.title"', 4)) ?? [];
        const labels = items.map((item) => (typeof item.label === "string" ? item.label : item.label.label));
        assert.deepEqual(labels, ["resource.app.header", "resource.local.title", "resource.package.empty", "resource.package.only"]);

        const packageOnly = items[3];
        assert.deepEqual(packageOnly?.label, { label: "resource.package.only", description: "package" });
        assert.equal(packageOnly?.detail, "Bare i pakken");
        assert.match(packageOnly?.documentation?.value ?? "", /From the components package 17\.15\.0/);

        const start = layout.offsetAt(packageOnly?.range?.start as Position);
        const end = layout.offsetAt(packageOnly?.range?.end as Position);
        assert.equal(layout.getText().slice(start, end), "resource.local.title");
    });

    it("offers nothing outside a binding", () => {
        assert.equal(fake.completion[0]?.provider.provideCompletionItems(layout, at(layout, '"custom-header-text"', 3)), undefined);
    });
});

describe("hover", () => {
    it("shows every language with its source for a known id", () => {
        const hover = fake.hover[0]?.provider.provideHover(layout, at(layout, '"resource.package.empty"', 5));
        const contents = hover?.contents as { value: string; supportHtml: boolean };
        assert.match(contents.value, /\| Bokmål \| Ikke oppgitt \| From the app, same as the package 17\.15\.0 \|/);
        assert.equal(contents.supportHtml, true);
    });

    it("says so for an unknown id in resourceBindings, and stays quiet about one app-frontend may know", () => {
        const missing = fake.hover[0]?.provider.provideHover(layout, at(layout, '"resource.unknown"', 3));
        assert.match(String(missing?.contents), /not in the app's texts or in the components package/);
        assert.equal(fake.hover[0]?.provider.provideHover(layout, at(layout, '"general.edit"', 3)), undefined);
    });
});

describe("inline preview", () => {
    const visible = (): Range => new Range(new Position(0, 0), layout.positionAt(layout.getText().length));

    it("shows the text after each known id, and nothing after an unknown one", () => {
        const hints = fake.inlayHints[0]?.provider.provideInlayHints(layout, visible()) ?? [];
        assert.deepEqual(
            hints.map((hint) => hint.label),
            ["Tittel fra appen", "Ikke oppgitt", "Overskrift"]
        );
        const closingQuote = layout.getText().indexOf('"resource.local.title"') + '"resource.local.title"'.length;
        assert.equal(layout.offsetAt(hints[0]?.position as Position), closingQuote);
    });

    it("shortens long texts to the configured length, and can be switched off", () => {
        fake.settings["altinnCustomComponents.inlinePreview.maxLength"] = 10;
        const hints = fake.inlayHints[0]?.provider.provideInlayHints(layout, visible()) ?? [];
        assert.equal(hints[0]?.label, "Tittel fr…");

        fake.settings["altinnCustomComponents.inlinePreview.enabled"] = false;
        assert.deepEqual(fake.inlayHints[0]?.provider.provideInlayHints(layout, visible()), []);
    });

    it("only answers for the range asked about", () => {
        const firstLines = new Range(new Position(0, 0), new Position(3, 0));
        assert.deepEqual(fake.inlayHints[0]?.provider.provideInlayHints(layout, firstLines), []);
    });
});

describe("go to definition", () => {
    it("points at the id's entry in the app's resource file", () => {
        const locations = fake.definition[0]?.provider.provideDefinition(layout, at(layout, '"resource.app.header"', 3)) ?? [];
        assert.equal(locations.length, 1);
        assert.equal(locations[0]?.uri.fsPath, appTexts);
        assert.equal(locations[0]?.range.line, 8, 'the line of "id": "resource.app.header" in the file written above');
    });

    it("points into the package's file for a package text", () => {
        const document = new FakeDocument(layoutPath, layoutText.replace("resource.app.header", "resource.package.only"));
        const locations = fake.definition[0]?.provider.provideDefinition(document, at(document, '"resource.package.only"', 3)) ?? [];
        assert.equal(locations[0]?.uri.fsPath, packageTexts);
    });
});

describe("diagnostics", () => {
    it("warns about unknown ids in resourceBindings only, shortly after a layout opens", async () => {
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        const found = fake.diagnostics.get(layout.uri.toString()) ?? [];
        assert.deepEqual(
            found.map((diagnostic) => diagnostic.message.split(" ")[0]),
            ['"resource.unknown"']
        );
        assert.equal(found[0]?.severity, 1);
        const start = layout.offsetAt(found[0]?.range.start as Position);
        assert.equal(layout.getText().slice(start, start + '"resource.unknown"'.length), '"resource.unknown"');
    });

    it("clears the warnings when an edit fixes the id", async () => {
        layout.setText(layoutText.replace("resource.unknown", "resource.package.only"));
        fake.listeners.change.forEach((listener) => listener({ document: layout }));
        await sleep(400);
        assert.deepEqual(fake.diagnostics.get(layout.uri.toString()), []);
    });

    it("can be switched off", async () => {
        fake.settings["altinnCustomComponents.diagnostics.enabled"] = false;
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        assert.equal(fake.diagnostics.has(layout.uri.toString()), false);
    });
});
