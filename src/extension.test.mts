import { after, before, beforeEach, describe, it, mock } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";

import { ExtensionMode, FakeDocument, Position, Range, fake } from "./vscode.fake.ts";
import {
    copiedEntryMessage,
    copiedMessage,
    duplicateMessage,
    nearMatchMessage,
    packageVersionMessage,
    removeAllCopiesTitle,
    removeCopyTitle,
    unknownPathMessage,
    unusedEntryMessage,
    usePackageIdTitle
} from "./presentation.ts";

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

function writeAppTexts(): void {
    write(appTexts, {
        language: "nb",
        resources: [
            { id: "resource.local.title", value: "Tittel fra appen" },
            { id: "resource.app.header", value: "Overskrift" },
            { id: "resource.package.empty", value: "Ikke oppgitt" }
        ]
    });
}

before(() => {
    writeAppTexts();
    write(packageTexts, {
        language: "nb",
        resources: [
            { id: "resource.package.empty", value: "Ikke oppgitt" },
            { id: "resource.package.only", value: "Bare i pakken" }
        ]
    });
    write(join(app, "wwwroot", "altinn-studio-custom-components", "package.json"), { version: "17.15.0" });
    write(join(app, "wwwroot", "altinn-studio-custom-components", "resourceBindingDefaults.json"), {
        "custom-header-text": { title: "resource.package.only", emptyFieldText: null }
    });
});

after(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
    fake.reset();
    layout = new FakeDocument(layoutPath, layoutText);
    fake.documents.push(layout);
    extension.activate({ subscriptions: [] } as never);
});

describe("activate", () => {
    it("registers each provider for layout files, and the hover also for the app's resource files", () => {
        assert.equal(fake.completion.length, 1);
        assert.deepEqual(
            fake.hover.map((registration) => registration.selector.pattern),
            ["**/App/ui/**/layouts/*.json", "**/App/config/texts/resource.*.json"]
        );
        assert.equal(fake.inlayHints.length, 1);
        assert.equal(fake.definition.length, 1);
        const selector = fake.completion[0]?.selector;
        assert.deepEqual(selector, { language: "json", scheme: "file", pattern: "**/App/ui/**/layouts/*.json" });
    });
});

describe("completion", () => {
    const complete = () => fake.completion[0]?.provider.provideCompletionItems(layout, at(layout, '"resource.local.title"', 4)) ?? [];

    it("offers every id inside a binding, in id order, with its text leading the row and the id beside it", () => {
        const items = complete();
        assert.deepEqual(
            items.map((item) => item.label),
            [
                { label: "Overskrift", description: "resource.app.header" },
                { label: "Tittel fra appen", description: "resource.local.title" },
                { label: "Ikke oppgitt", description: "resource.package.empty" },
                { label: "Bare i pakken", description: "resource.package.only" }
            ]
        );
        assert.deepEqual(
            items.map((item) => item.sortText),
            ["resource.app.header", "resource.local.title", "resource.package.empty", "resource.package.only"]
        );
    });

    it("inserts the id over the whole string, and finds it by the id or by words from its text", () => {
        const packageOnly = complete()[3];
        assert.equal(packageOnly?.insertText, "resource.package.only");
        assert.equal(packageOnly?.filterText, "resource.package.only Bare i pakken");
        const start = layout.offsetAt(packageOnly?.range?.start as Position);
        const end = layout.offsetAt(packageOnly?.range?.end as Position);
        assert.equal(layout.getText().slice(start, end), "resource.local.title");
    });

    it("names the language and source in the details, with every language in the documentation", () => {
        const packageOnly = complete()[3];
        assert.equal(packageOnly?.detail, "Bokmål: From the components package 17.15.0");
        assert.match(packageOnly?.documentation?.value ?? "", /\| Bokmål \| Bare i pakken \| v17\.15\.0 \|/);
    });

    it("shortens long texts on the row and marks empty ones", () => {
        const long = "En svært lang tekst som fortsetter langt forbi det som får plass i en rad i listen";
        writeFileSync(
            appTexts,
            JSON.stringify({
                language: "nb",
                resources: [
                    { id: "resource.local.title", value: long },
                    { id: "resource.app.header", value: "" }
                ]
            })
        );
        try {
            const items = complete();
            const row = (id: string) => items.find((item) => typeof item.label !== "string" && item.label.description === id);
            assert.deepEqual(row("resource.local.title")?.label, {
                label: "En svært lang tekst som fortsetter langt forbi det som får…",
                description: "resource.local.title"
            });
            assert.equal(row("resource.local.title")?.filterText, `resource.local.title ${long}`);
            assert.deepEqual(row("resource.app.header")?.label, { label: "(empty)", description: "resource.app.header" });
        } finally {
            writeAppTexts();
        }
    });

    it("offers nothing outside a binding", () => {
        assert.equal(fake.completion[0]?.provider.provideCompletionItems(layout, at(layout, '"custom-header-text"', 3)), undefined);
    });
});

describe("completion in dataModelBindings", () => {
    it("lists the model's paths as fields with their types, keeping the model's order", () => {
        write(join(app, "ui", "layout-sets.json"), { sets: [{ id: "form", dataType: "Main" }] });
        write(join(app, "models", "Main.schema.json"), {
            properties: { b: { type: "string" }, a: { type: "array", items: { properties: { c: {} } } } }
        });
        try {
            const text = JSON.stringify({ tagName: "custom-x", dataModelBindings: { simpleBinding: "x" } });
            const document = new FakeDocument(layoutPath, text);
            const items = fake.completion[0]?.provider.provideCompletionItems(document, at(document, '"x"')) ?? [];
            assert.deepEqual(
                items.map((item) => [item.label, item.kind, item.sortText]),
                [
                    [{ label: "b", description: "string" }, 4, "0"],
                    [{ label: "a", description: "list of object" }, 4, "1"],
                    [{ label: "a.c", description: "value" }, 4, "2"]
                ]
            );
            const range = items[0]?.range as Range;
            assert.equal(text.slice(document.offsetAt(range.start), document.offsetAt(range.end)), "x");

            write(join(app, "models", "Other.schema.json"), { properties: { other: { type: "number" } } });
            const objectText = JSON.stringify({ tagName: "custom-x", dataModelBindings: { data: { dataType: "Other", field: "y" } } });
            const objectDocument = new FakeDocument(join(app, "ui", "form", "layouts", "Object.json"), objectText);
            const fields = fake.completion[0]?.provider.provideCompletionItems(objectDocument, at(objectDocument, '"y"')) ?? [];
            assert.deepEqual(
                fields.map((item) => item.label),
                [{ label: "other", description: "number" }]
            );
        } finally {
            rmSync(join(app, "ui", "layout-sets.json"));
            rmSync(join(app, "models"), { recursive: true });
        }
    });
});

describe("hover", () => {
    it("shows every language with its source for a known id", () => {
        const hover = fake.hover[0]?.provider.provideHover(layout, at(layout, '"resource.package.empty"', 5));
        const contents = hover?.contents as { value: string; supportHtml: boolean };
        assert.match(contents.value, /\| Bokmål \| Ikke oppgitt \| App, same as v17\.15\.0 \|/);
        assert.equal(contents.supportHtml, true);
    });

    it("says so for an unknown id in resourceBindings, and stays quiet about one app-frontend may know", () => {
        const missing = fake.hover[0]?.provider.provideHover(layout, at(layout, '"resource.unknown"', 3));
        assert.match(String(missing?.contents), /not in the app's texts or in the components package/);
        assert.equal(fake.hover[0]?.provider.provideHover(layout, at(layout, '"general.edit"', 3)), undefined);
    });

    it("shows a resourceBindings key's default with its texts, over the key", () => {
        const hover = fake.hover[0]?.provider.provideHover(layout, at(layout, '"title": "resource.local.title"', 2));
        const contents = hover?.contents as { value: string; supportHtml: boolean };
        assert.match(contents.value, /^\*\*title\*\* in custom-header-text\n\nDefault: "resource\.package\.only"\./);
        assert.match(contents.value, /\| Bokmål \| Bare i pakken \| v17\.15\.0 \|/);
        assert.equal(contents.supportHtml, true);
        const range = hover?.range as Range;
        assert.equal(layout.getText().slice(layout.offsetAt(range.start), layout.offsetAt(range.end)), '"title"');
        const empty = fake.hover[0]?.provider.provideHover(layout, at(layout, '"emptyFieldText"', 2));
        assert.match((empty?.contents as { value: string }).value, /No default/);
    });
});

describe("hover on a component's tagName", () => {
    it("shows its bindings, its text keys with their defaults and the documentation link, from the package's files", () => {
        const keysFile = join(app, "wwwroot", "altinn-studio-custom-components", "dataModelBindingKeys.json");
        // Read once without the file, so the store has to notice it appearing.
        const before = fake.hover[0]?.provider.provideHover(layout, at(layout, '"custom-header-text"', 3));
        assert.doesNotMatch((before?.contents as { value: string }).value, /Data model bindings/);
        write(keysFile, { "custom-header-text": { expected: [], deprecated: {} } });
        try {
            const hover = fake.hover[0]?.provider.provideHover(layout, at(layout, '"custom-header-text"', 3));
            assert.equal(
                (hover?.contents as { value: string }).value,
                [
                    "**custom-header-text**",
                    "Data model bindings:\n\n- Reads no data model binding.",
                    'Text keys (resourceBindings) and their defaults:\n\n- title: "resource.package.only", Bare i pakken\n- emptyFieldText: no default',
                    "[Documentation and example](https://arkitektum.github.io/altinn-studio-custom-components-docs/#component-custom-header-text)"
                ].join("\n\n")
            );
            const range = hover?.range as Range;
            assert.equal(layout.getText().slice(layout.offsetAt(range.start), layout.offsetAt(range.end)), '"custom-header-text"');
            // Altinn's own component type is not a tag name.
            assert.equal(fake.hover[0]?.provider.provideHover(layout, at(layout, '"Custom"', 3)), undefined);
        } finally {
            rmSync(keysFile, { force: true });
        }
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
        assert.equal((locations[0]?.range as Position | undefined)?.line, 8, 'the line of "id": "resource.app.header" in the file written above');
    });

    it("points into the package's file for a package text", () => {
        const document = new FakeDocument(layoutPath, layoutText.replace("resource.app.header", "resource.package.only"));
        const locations = fake.definition[0]?.provider.provideDefinition(document, at(document, '"resource.package.only"', 3)) ?? [];
        assert.equal(locations[0]?.uri.fsPath, packageTexts);
    });

    it("puts the preview language's entry first", () => {
        const appNn = join(app, "config", "texts", "resource.nn.json");
        write(appNn, { language: "nn", resources: [{ id: "resource.app.header", value: "Overskrift nn" }] });
        try {
            const paths = () =>
                (fake.definition[0]?.provider.provideDefinition(layout, at(layout, '"resource.app.header"', 3)) ?? []).map(
                    (location) => location.uri.fsPath
                );
            assert.deepEqual(paths(), [appTexts, appNn]);
            fake.settings["altinnCustomComponents.previewLanguage"] = "nn";
            assert.deepEqual(paths(), [appNn, appTexts]);
        } finally {
            rmSync(appNn);
        }
    });
});

describe("copies of package texts in the app's resource file", () => {
    it("hints at each copied entry, and offers removing it or every copy", async () => {
        const text = JSON.stringify(
            {
                language: "nb",
                resources: [
                    { id: "resource.package.empty", value: "Ikke oppgitt" },
                    { id: "resource.local.title", value: "Tittel fra appen" },
                    { id: "resource.package.only", value: "Bare i pakken" }
                ]
            },
            null,
            4
        );
        const document = new FakeDocument(appTexts, text);
        fake.documents.push(document);
        fake.listeners.open.forEach((listener) => listener(document));
        await sleep(400);
        const hints = fake.diagnostics.get(document.uri.toString()) ?? [];
        assert.deepEqual(
            hints.map((diagnostic) => [diagnostic.severity, diagnostic.source, diagnostic.message]),
            [
                [3, "Altinn Custom Components", copiedEntryMessage("resource.package.empty", "nb")],
                [3, "Altinn Custom Components", copiedEntryMessage("resource.package.only", "nb")]
            ]
        );
        const hinted = hints[0]?.range as Range;
        assert.equal(text.slice(document.offsetAt(hinted.start), document.offsetAt(hinted.end)), '"resource.package.empty"');

        const position = at(document, '"resource.package.only"', 3);
        const actions = fake.codeActions[0]!.provider.provideCodeActions(document, new Range(position, position));
        assert.deepEqual(
            actions.map((action) => [action.title, action.kind, action.isPreferred]),
            [
                [removeCopyTitle("resource.package.only"), "quickfix", true],
                [removeAllCopiesTitle(2), "quickfix", false]
            ]
        );
        const apply = (edit: { replacements: { range: Range; newText: string }[] } | undefined): string[] => {
            const result = [...(edit?.replacements ?? [])]
                .map((replacement) => ({
                    from: document.offsetAt(replacement.range.start),
                    to: document.offsetAt(replacement.range.end),
                    newText: replacement.newText
                }))
                .sort((a, b) => b.from - a.from)
                .reduce((current, change) => current.slice(0, change.from) + change.newText + current.slice(change.to), text);
            return (JSON.parse(result) as { resources: { id: string }[] }).resources.map((entry) => entry.id);
        };
        assert.deepEqual(apply(actions[0]?.edit), ["resource.package.empty", "resource.local.title"]);
        assert.deepEqual(apply(actions[1]?.edit), ["resource.local.title"]);
        const own = at(document, '"resource.local.title"', 3);
        assert.deepEqual(fake.codeActions[0]!.provider.provideCodeActions(document, new Range(own, own)), []);
        assert.deepEqual(fake.codeActions[0]!.metadata, { providedCodeActionKinds: ["quickfix"] });

        const singleText = JSON.stringify({ language: "nb", resources: [{ id: "resource.package.only", value: "Bare i pakken" }] }, null, 4);
        const single = new FakeDocument(appTexts, singleText);
        const singleAt = at(single, '"resource.package.only"', 3);
        fake.documents.splice(fake.documents.indexOf(document), 1, single);
        assert.deepEqual(
            fake.codeActions[0]!.provider.provideCodeActions(single, new Range(singleAt, singleAt)).map((action) => action.title),
            [removeCopyTitle("resource.package.only")]
        );
        const plain = new FakeDocument(appTexts, singleText, "plaintext");
        assert.deepEqual(fake.codeActions[0]!.provider.provideCodeActions(plain, new Range(singleAt, singleAt)), []);

        fake.settings["altinnCustomComponents.diagnostics.enabled"] = false;
        fake.listeners.open.forEach((listener) => listener(document));
        await sleep(400);
        assert.equal(fake.diagnostics.has(document.uri.toString()), false);
    });
});

describe("unused entries in the app's resource file", () => {
    it("fades each entry nothing uses, by the package's rules, and redraws when a layout starts naming it", async () => {
        const rules = join(app, "wwwroot", "altinn-studio-custom-components", "textUsageRules.json");
        write(rules, { answeredByAltinn: ["appName"], formDataResourceIdPatterns: {} });
        mkdirSync(join(layoutPath, ".."), { recursive: true });
        writeFileSync(layoutPath, layoutText);
        try {
            const text = JSON.stringify(
                {
                    language: "nb",
                    resources: [
                        { id: "app.unused", value: "Ubrukt" },
                        { id: "appName", value: "Appens navn" },
                        { id: "resource.package.empty", value: "Ikke oppgitt" },
                        { id: "resource.app.header", value: "Overskrift" }
                    ]
                },
                null,
                4
            );
            const document = new FakeDocument(appTexts, text);
            fake.documents.push(document);
            fake.listeners.open.forEach((listener) => listener(document));
            await sleep(400);
            const hints = () =>
                (fake.diagnostics.get(document.uri.toString()) ?? []).map((diagnostic) => [diagnostic.severity, diagnostic.message, diagnostic.tags]);
            assert.deepEqual(hints(), [
                [3, copiedEntryMessage("resource.package.empty", "nb"), undefined],
                [3, unusedEntryMessage("app.unused"), [1]]
            ]);

            const naming = new FakeDocument(layoutPath, layoutText.replace("resource.app.header", "app.unused"));
            fake.documents.splice(fake.documents.indexOf(layout), 1, naming);
            fake.listeners.change.forEach((listener) => listener({ document: naming }));
            await sleep(400);
            assert.deepEqual(hints(), [
                [3, copiedEntryMessage("resource.package.empty", "nb"), undefined],
                [3, unusedEntryMessage("resource.app.header"), [1]]
            ]);

            // Closed without saving, the layout names what the file on disk does.
            fake.documents.splice(fake.documents.indexOf(naming), 1);
            fake.listeners.close.forEach((listener) => listener(naming));
            await sleep(400);
            assert.deepEqual(hints(), [
                [3, copiedEntryMessage("resource.package.empty", "nb"), undefined],
                [3, unusedEntryMessage("app.unused"), [1]]
            ]);
            fake.documents.push(naming);

            // A layout with an error may name any id after it, so nothing is called unused until it is valid again.
            const broken = new FakeDocument(layoutPath, layoutText.replace("{", "{ , "));
            fake.documents.splice(fake.documents.indexOf(naming), 1, broken);
            fake.listeners.change.forEach((listener) => listener({ document: broken }));
            await sleep(400);
            assert.deepEqual(hints(), [[3, copiedEntryMessage("resource.package.empty", "nb"), undefined]]);
            fake.documents.splice(fake.documents.indexOf(broken), 1, naming);
            fake.listeners.change.forEach((listener) => listener({ document: naming }));
            await sleep(400);
            assert.equal(hints().length, 2);

            rmSync(rules);
            fake.listeners.open.forEach((listener) => listener(document));
            await sleep(400);
            assert.deepEqual(hints(), [[3, copiedEntryMessage("resource.package.empty", "nb"), undefined]]);
        } finally {
            rmSync(rules, { force: true });
            rmSync(layoutPath, { force: true });
        }
    });
});

describe("app texts the package has under another id", () => {
    it("hints in the resource file and the layout, and switches the layouts to the package id and removes the entry", async () => {
        const rules = join(app, "wwwroot", "altinn-studio-custom-components", "textUsageRules.json");
        write(rules, { answeredByAltinn: ["appName"], formDataResourceIdPatterns: {} });
        const pageText = layoutText.replace("resource.app.header", "app.copy");
        const footer = join(app, "ui", "footer.json");
        mkdirSync(join(layoutPath, ".."), { recursive: true });
        writeFileSync(layoutPath, pageText);
        const resourceText = JSON.stringify(
            {
                language: "nb",
                resources: [
                    { id: "app.copy", value: "Bare i pakken" },
                    { id: "appName", value: "Bare i pakken" },
                    { id: "resource.local.title", value: "Tittel fra appen" }
                ]
            },
            null,
            4
        );
        writeFileSync(appTexts, resourceText);
        try {
            const message = duplicateMessage("app.copy", ["resource.package.only"], false);
            const document = new FakeDocument(appTexts, resourceText);
            const page = new FakeDocument(layoutPath, pageText);
            fake.documents.splice(0, fake.documents.length, page, document);
            fake.listeners.open.forEach((listener) => listener(document));
            fake.listeners.open.forEach((listener) => listener(page));
            await sleep(400);
            // appName is read by Altinn, so it gets no hint.
            assert.deepEqual(
                (fake.diagnostics.get(document.uri.toString()) ?? []).map((diagnostic) => diagnostic.message),
                [message]
            );
            assert.ok((fake.diagnostics.get(page.uri.toString()) ?? []).some((diagnostic) => diagnostic.message === message));

            const [, inResources, inLayouts] = fake.codeActions;
            assert.deepEqual(
                [inResources?.selector.pattern, inLayouts?.selector.pattern],
                ["**/App/config/texts/resource.*.json", "**/App/ui/**/layouts/*.json"]
            );
            const fromEntry = at(document, '"app.copy"', 3);
            const fromLayout = at(page, '"app.copy"', 3);
            for (const actions of [
                inResources!.provider.provideCodeActions(document, new Range(fromEntry, fromEntry)),
                inLayouts!.provider.provideCodeActions(page, new Range(fromLayout, fromLayout))
            ]) {
                assert.deepEqual(
                    actions.map((action) => [action.title, action.kind, action.isPreferred]),
                    [[usePackageIdTitle("app.copy", "resource.package.only"), "quickfix", true]]
                );
                const replacements = (actions[0]?.edit as { replacements: { uri: { fsPath: string }; range: Range; newText: string }[] })
                    .replacements;
                const applied = (path: string, source: FakeDocument): string =>
                    replacements
                        .filter((replacement) => replacement.uri.fsPath === path)
                        .map((replacement) => ({
                            from: source.offsetAt(replacement.range.start),
                            to: source.offsetAt(replacement.range.end),
                            newText: replacement.newText
                        }))
                        .sort((a, b) => b.from - a.from)
                        .reduce((current, change) => current.slice(0, change.from) + change.newText + current.slice(change.to), source.getText());
                assert.equal(applied(layoutPath, page), layoutText.replace('"resource.app.header"', '"resource.package.only"'));
                assert.deepEqual(
                    (JSON.parse(applied(appTexts, document)) as { resources: { id: string }[] }).resources.map((entry) => entry.id),
                    ["appName", "resource.local.title"]
                );
            }
            const own = at(document, '"resource.local.title"', 3);
            assert.deepEqual(inResources!.provider.provideCodeActions(document, new Range(own, own)), []);

            // The footer is not changed by the fix, so an id it names keeps the hint, with a word on it, and gets no fix.
            write(footer, { footer: [{ type: "Text", title: "app.copy" }] });
            fake.listeners.open.forEach((listener) => listener(document));
            await sleep(400);
            assert.deepEqual(
                (fake.diagnostics.get(document.uri.toString()) ?? []).map((diagnostic) => diagnostic.message),
                [duplicateMessage("app.copy", ["resource.package.only"], true)]
            );
            assert.deepEqual(inResources!.provider.provideCodeActions(document, new Range(fromEntry, fromEntry)), []);
        } finally {
            rmSync(footer, { force: true });
            rmSync(rules, { force: true });
            rmSync(layoutPath, { force: true });
            writeAppTexts();
        }
    });
});

describe("app texts close to a package text", () => {
    it("hints at an entry whose text is close to one the package has under another id", async () => {
        const text = JSON.stringify({ language: "nb", resources: [{ id: "app.near", value: "bare i  pakken!" }] }, null, 4);
        const document = new FakeDocument(appTexts, text);
        fake.documents.push(document);
        fake.listeners.open.forEach((listener) => listener(document));
        await sleep(400);
        assert.deepEqual(
            (fake.diagnostics.get(document.uri.toString()) ?? []).map((diagnostic) => [diagnostic.severity, diagnostic.message]),
            [[3, nearMatchMessage("app.near", "nb", [{ packageId: "resource.package.only", text: "Bare i pakken" }])]]
        );
    });
});

describe("outdated components package", () => {
    it("hints on the version in the app's package.json once npm says a newer one is out", async () => {
        const fetched: string[] = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string) => (fetched.push(String(url)), Response.json({ latest: "17.18.6" }))) as typeof fetch;
        try {
            const text = JSON.stringify({ dependencies: { "@arkitektum/altinn-studio-custom-components": "^17.0.0" } }, null, 4);
            const document = new FakeDocument(join(app, "package.json"), text);
            fake.documents.push(document);
            fake.listeners.open.forEach((listener) => listener(document));
            await sleep(400);
            // The first look starts the lookup; its answer draws the hint.
            await sleep(400);
            const hints = fake.diagnostics.get(document.uri.toString()) ?? [];
            // The installed version is the wwwroot copy's, 17.15.0, not the ^17.0.0 written in package.json.
            assert.deepEqual(
                hints.map((diagnostic) => [diagnostic.severity, diagnostic.source, diagnostic.message]),
                [[3, "Altinn Custom Components", packageVersionMessage("17.15.0", "17.18.6")]]
            );
            const range = hints[0]?.range as Range;
            assert.equal(text.slice(document.offsetAt(range.start), document.offsetAt(range.end)), '"^17.0.0"');
            assert.equal(fetched.length, 1);

            fake.settings["altinnCustomComponents.packageVersionCheck.enabled"] = false;
            fake.listeners.open.forEach((listener) => listener(document));
            await sleep(400);
            assert.equal(fake.diagnostics.has(document.uri.toString()), false);
            // A package.json outside an App folder is not looked at.
            fake.settings["altinnCustomComponents.packageVersionCheck.enabled"] = true;
            const other = new FakeDocument(join(root, "package.json"), text);
            fake.listeners.open.forEach((listener) => listener(other));
            await sleep(400);
            assert.equal(fake.diagnostics.has(other.uri.toString()), false);
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});

describe("unknown dataModelBindings paths", () => {
    it("warns on a path the layout set's model does not have, and redraws when the model changes", async () => {
        write(join(app, "ui", "layout-sets.json"), { sets: [{ id: "form", dataType: "Main" }] });
        const model = join(app, "models", "Main.schema.json");
        write(model, { properties: { skjema: { properties: { navn: { type: "string" } } } } });
        try {
            const text = JSON.stringify({
                data: { layout: [{ id: "a", dataModelBindings: { simpleBinding: "skjema.ukjent", known: "skjema.navn" } }] }
            });
            const document = new FakeDocument(join(app, "ui", "form", "layouts", "Bound.json"), text);
            fake.documents.push(document);
            fake.listeners.open.forEach((listener) => listener(document));
            await sleep(400);
            const warnings = () =>
                (fake.diagnostics.get(document.uri.toString()) ?? []).map((diagnostic) => [diagnostic.severity, diagnostic.message]);
            assert.deepEqual(warnings(), [[1, unknownPathMessage("skjema.ukjent", "Main")]]);

            write(model, { properties: { skjema: { properties: { navn: { type: "string" }, ukjent: { type: "string" } } } } });
            utimesSync(model, new Date(), new Date(Date.now() + 5000));
            fake.watchers.find((watcher) => watcher.glob === "**/App/models/*.schema.json")?.fire("change");
            await sleep(400);
            assert.deepEqual(warnings(), []);
        } finally {
            rmSync(join(app, "ui", "layout-sets.json"));
            rmSync(join(app, "models"), { recursive: true });
        }
    });
});

describe("hover in the app's resource files", () => {
    it("shows an entry's texts and the layouts that name it, and nothing on its value", () => {
        mkdirSync(join(layoutPath, ".."), { recursive: true });
        writeFileSync(layoutPath, layoutText);
        try {
            const registration = fake.hover.find((candidate) => candidate.selector.pattern === "**/App/config/texts/resource.*.json");
            const resourceFile = new FakeDocument(appTexts, readFileSync(appTexts, "utf8"));
            const provider = registration!.provider;
            const hover = provider.provideHover(resourceFile, at(resourceFile, '"resource.app.header"', 3));
            const value = (hover?.contents as { value: string } | undefined)?.value ?? "";
            assert.match(value, /^\*\*resource\.app\.header\*\*/);
            assert.match(value, /Named in 1 layout: DisplayLayout\.json \(form\)\.$/);
            assert.equal(provider.provideHover(resourceFile, at(resourceFile, '"Overskrift"', 3)), undefined);
        } finally {
            rmSync(layoutPath);
        }
    });
});

describe("references", () => {
    it("lists the uses in every layout from a layout, and the entries first when declarations are asked for", () => {
        const second = join(app, "ui", "pdf", "layouts", "Second.json");
        write(second, { data: { layout: [{ id: "b", type: "Header", textResourceBindings: { title: "resource.app.header" } }] } });
        try {
            assert.deepEqual(
                fake.references.map((registration) => registration.selector.pattern),
                ["**/App/ui/**/layouts/*.json", "**/App/config/texts/resource.*.json"]
            );
            const provider = fake.references[0]!.provider;
            const position = at(layout, '"resource.app.header"', 3);
            const files = (includeDeclaration: boolean) =>
                (provider.provideReferences(layout, position, { includeDeclaration }) ?? []).map((location) => location.uri.fsPath);
            assert.deepEqual(files(false), [layoutPath, second]);
            assert.deepEqual(files(true), [appTexts, layoutPath, second]);
            const inLayout = provider.provideReferences(layout, position, { includeDeclaration: false })![0]!.range as Range;
            assert.equal(layout.getText().slice(layout.offsetAt(inLayout.start), layout.offsetAt(inLayout.end)), '"resource.app.header"');
        } finally {
            rmSync(join(app, "ui", "pdf"), { recursive: true });
        }
    });

    it("lists the layouts that use an entry from the app's resource file, and nothing away from an id", () => {
        // Found from a resource file, layouts are the app's saved ones.
        mkdirSync(join(layoutPath, ".."), { recursive: true });
        writeFileSync(layoutPath, layoutText);
        const resourceFile = new FakeDocument(appTexts, readFileSync(appTexts, "utf8"));
        const provider = fake.references[1]!.provider;
        let fromEntry;
        try {
            fromEntry = provider.provideReferences(resourceFile, at(resourceFile, '"resource.app.header"', 3), { includeDeclaration: false }) ?? [];
        } finally {
            rmSync(layoutPath);
        }
        assert.deepEqual(
            fromEntry.map((location) => location.uri.fsPath),
            [layoutPath]
        );
        assert.equal(provider.provideReferences(resourceFile, at(resourceFile, '"Overskrift"', 3), { includeDeclaration: false }), undefined);
        assert.equal(provider.provideReferences(layout, at(layout, '"custom-header-text"', 3), { includeDeclaration: false }), undefined);
    });
});

describe("rename", () => {
    it("prepares and renames an app-only id in the layouts and the app's resource file", () => {
        const second = join(app, "ui", "pdf", "layouts", "Second.json");
        write(second, { data: { layout: [{ id: "b", type: "Header", textResourceBindings: { title: "resource.app.header" } }] } });
        try {
            const provider = fake.rename[0]!.provider;
            const position = at(layout, '"resource.app.header"', 3);
            const prepared = provider.prepareRename(layout, position);
            assert.equal(prepared.placeholder, "resource.app.header");
            assert.equal(layout.getText().slice(layout.offsetAt(prepared.range.start), layout.offsetAt(prepared.range.end)), "resource.app.header");

            const edit = provider.provideRenameEdits(layout, position, "resource.app.renamed");
            const replaced = (edit?.replacements ?? []).map((replacement) => [replacement.uri.fsPath, replacement.newText]);
            assert.deepEqual(replaced, [
                [layoutPath, '"resource.app.renamed"'],
                [second, '"resource.app.renamed"'],
                [appTexts, '"resource.app.renamed"']
            ]);
            const inLayout = edit?.replacements[0]?.range as Range;
            assert.equal(layout.getText().slice(layout.offsetAt(inLayout.start), layout.offsetAt(inLayout.end)), '"resource.app.header"');
        } finally {
            rmSync(join(app, "ui", "pdf"), { recursive: true });
        }
    });

    it("refuses a package id, a string that is not a text id and a taken new id, with the reason", () => {
        const provider = fake.rename[0]!.provider;
        assert.throws(() => provider.prepareRename(layout, at(layout, '"resource.package.empty"', 3)), /is in the components package/);
        assert.throws(() => provider.prepareRename(layout, at(layout, '"custom-header-text"', 3)), /Only a text id can be renamed here/);
        const typing = new FakeDocument(join(app, "ui", "form", "layouts", "Typing.json"), '{ "resourceBindings": { "title": "resource.app.header\n');
        assert.throws(() => provider.prepareRename(typing, at(typing, '"resource.app', 3)), /Only a text id can be renamed here/);
        assert.throws(() => provider.provideRenameEdits(layout, at(layout, '"resource.app.header"', 3), "resource.local.title"), /already in/);
        assert.equal(provider.provideRenameEdits(layout, at(layout, '"custom-header-text"', 3), "x.y"), undefined);
    });
});

describe("diagnostics", () => {
    it("warns about unknown ids in resourceBindings only, shortly after a layout opens", async () => {
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        const found = (fake.diagnostics.get(layout.uri.toString()) ?? []).filter((diagnostic) => diagnostic.severity === 1);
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
        assert.deepEqual(
            (fake.diagnostics.get(layout.uri.toString()) ?? []).filter((diagnostic) => diagnostic.severity === 1),
            []
        );
    });

    it("hints at a known id without a text in one of the app's languages", async () => {
        const appNn = join(app, "config", "texts", "resource.nn.json");
        write(appNn, { language: "nn", resources: [{ id: "resource.app.header", value: "Overskrift nn" }] });
        try {
            fake.listeners.open.forEach((listener) => listener(layout));
            await sleep(400);
            const hints = (fake.diagnostics.get(layout.uri.toString()) ?? []).filter(
                (diagnostic) => diagnostic.severity === 3 && diagnostic.message.includes(" has no ")
            );
            assert.deepEqual(
                hints.map((diagnostic) => diagnostic.message.split(" ")[0]),
                ['"resource.local.title"', '"resource.package.empty"']
            );
            assert.equal(hints[0]?.source, "Altinn Custom Components");
        } finally {
            rmSync(appNn);
        }
    });

    it("hints at an app text that is the same as the package's", async () => {
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        const copies = (fake.diagnostics.get(layout.uri.toString()) ?? []).filter((diagnostic) => diagnostic.message.startsWith("The app's"));
        assert.deepEqual(
            copies.map((diagnostic) => [diagnostic.severity, diagnostic.message]),
            [[3, copiedMessage("resource.package.empty", ["nb"])]]
        );
    });

    it("shows nothing for a layout closed right after an edit, and shows it again once it is opened", async () => {
        const uri = layout.uri.toString();
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        assert.ok(fake.diagnostics.has(uri));
        const index = fake.documents.indexOf(layout);
        try {
            fake.listeners.change.forEach((listener) => listener({ document: layout }));
            fake.documents.splice(index, 1);
            fake.listeners.close.forEach((listener) => listener(layout));
            assert.equal(fake.diagnostics.has(uri), false);
            await sleep(400);
            assert.equal(fake.diagnostics.has(uri), false);
        } finally {
            fake.documents.splice(index, 0, layout);
        }
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        assert.ok(fake.diagnostics.has(uri));
    });

    it("can be switched off", async () => {
        fake.settings["altinnCustomComponents.diagnostics.enabled"] = false;
        fake.listeners.open.forEach((listener) => listener(layout));
        await sleep(400);
        assert.equal(fake.diagnostics.has(layout.uri.toString()), false);
    });
});

describe("update check", () => {
    /** Activates in the given mode, lets the startup delay pass, and returns the URLs fetched. */
    async function fetchedAfterStartup(extensionMode: number, settings: Record<string, unknown> = {}): Promise<string[]> {
        fake.reset();
        fake.settings = settings;
        const fetched: string[] = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string) => (fetched.push(String(url)), new Response("{}", { status: 404 }))) as typeof fetch;
        mock.timers.enable({ apis: ["setTimeout"] });
        const subscriptions: { dispose(): void }[] = [];
        try {
            extension.activate({
                subscriptions,
                extensionMode,
                extension: { packageJSON: { version: "1.2.0" } },
                globalState: { get: () => undefined, update: async () => undefined }
            } as never);
            mock.timers.tick(10_000);
            await sleep(0);
        } finally {
            mock.timers.reset();
            subscriptions.forEach((subscription) => subscription.dispose());
            globalThis.fetch = realFetch;
        }
        return fetched;
    }

    it("registers the Check for Updates command", () => {
        assert.equal(typeof fake.commands.get("altinnCustomComponents.checkForUpdates"), "function");
    });

    it("checks GitHub at startup in an installed extension, not when it runs from source", async () => {
        assert.equal((await fetchedAfterStartup(ExtensionMode.Production)).length, 1);
        assert.deepEqual(await fetchedAfterStartup(ExtensionMode.Development), []);
        assert.deepEqual(await fetchedAfterStartup(ExtensionMode.Test), []);
    });

    it("can be switched off", async () => {
        assert.deepEqual(await fetchedAfterStartup(ExtensionMode.Production, { "altinnCustomComponents.updateCheck.enabled": false }), []);
    });

    it("installs a newer release from a file: address and offers to reload", async () => {
        const vsix = new TextEncoder().encode("vsix bytes");
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string) =>
            String(url).endsWith(".vsix")
                ? new Response(vsix, { status: 200 })
                : new Response(
                      JSON.stringify({
                          tag_name: "v1.3.0",
                          html_url: "https://github.com/example/releases/tag/v1.3.0",
                          assets: [
                              {
                                  name: "altinn-studio-custom-components-vscode-1.3.0.vsix",
                                  browser_download_url: "https://github.com/example/releases/download/v1.3.0/x.vsix"
                              }
                          ]
                      }),
                      { status: 200 }
                  )) as typeof fetch;
        fake.reset();
        extension.activate({
            subscriptions: [],
            extension: { packageJSON: { version: "1.2.0" } },
            globalState: { get: () => undefined, update: async () => undefined }
        } as never);
        fake.answers = ["Install", "Reload Window"];
        let installed: { scheme: string; existed: boolean; content: string; path: string } | undefined;
        fake.onExecute = (id, args) => {
            if (id === "workbench.extensions.installExtension") {
                const uri = args[0] as { scheme: string; fsPath: string };
                installed = {
                    scheme: uri.scheme,
                    existed: existsSync(uri.fsPath),
                    content: existsSync(uri.fsPath) ? readFileSync(uri.fsPath, "utf8") : "",
                    path: uri.fsPath
                };
            }
        };
        try {
            await fake.commands.get("altinnCustomComponents.checkForUpdates")?.();
        } finally {
            globalThis.fetch = realFetch;
        }

        assert.deepEqual(
            fake.messages.map((message) => message.kind),
            ["information", "information"],
            JSON.stringify(fake.messages)
        );
        assert.equal(installed?.scheme, "file");
        assert.equal(installed?.existed, true);
        assert.equal(installed?.content, "vsix bytes");
        assert.ok(installed.path.endsWith("altinn-studio-custom-components-vscode-1.3.0.vsix"));
        assert.equal(existsSync(installed.path), false, "the downloaded file is removed afterwards");
        assert.deepEqual(
            fake.executed.map((command) => command.id),
            ["workbench.extensions.installExtension", "workbench.action.reloadWindow"]
        );
    });

    it("shows the error and offers the release page when the download fails", async () => {
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string) =>
            String(url).endsWith(".vsix")
                ? new Response("", { status: 404 })
                : new Response(
                      JSON.stringify({
                          tag_name: "v1.3.0",
                          html_url: "https://github.com/example/releases/tag/v1.3.0",
                          assets: [{ name: "altinn-studio-custom-components-vscode-1.3.0.vsix", browser_download_url: "https://example/x.vsix" }]
                      }),
                      { status: 200 }
                  )) as typeof fetch;
        fake.reset();
        extension.activate({
            subscriptions: [],
            extension: { packageJSON: { version: "1.2.0" } },
            globalState: { get: () => undefined, update: async () => undefined }
        } as never);
        fake.answers = ["Install", "Open release"];
        try {
            await fake.commands.get("altinnCustomComponents.checkForUpdates")?.();
        } finally {
            globalThis.fetch = realFetch;
        }
        assert.equal(fake.messages[1]?.kind, "error");
        assert.match(fake.messages[1]?.message ?? "", /Could not install Altinn Custom Components 1\.3\.0: the download answered 404/);
        assert.deepEqual(fake.opened, ["https:" + "//github.com/example/releases/tag/v1.3.0"]);
        assert.deepEqual(fake.executed, []);
    });
});

describe("manifest", () => {
    it("runs in untrusted folders, since it only reads the app's JSON files", () => {
        const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
        assert.deepEqual(manifest.capabilities?.untrustedWorkspaces, { supported: true });
    });
});
