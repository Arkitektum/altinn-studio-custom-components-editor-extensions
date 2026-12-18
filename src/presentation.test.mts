import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    bindingEntries,
    bindingKeyHover,
    bindingKeyMarkdown,
    completionEntry,
    componentLines,
    componentMarkdown,
    copiedMessage,
    describeSource,
    duplicateMessage,
    entryHoverMarkdown,
    entryUsageMessage,
    hoverMarkdown,
    inlinePreviews,
    languageName,
    missingMessage,
    nearMatchMessage,
    shortSource,
    shortText,
    textRows,
    unknownPathMessage,
    untranslatedMessage,
    unusedEntryMessage,
    usePackageIdTitle
} from "./presentation.ts";
import type { BindingKey } from "./bindingKeys.ts";
import { buildAppTexts } from "./appTexts.ts";
import { findReferences } from "./textReferences.ts";
import { parseJsonTree } from "./jsonTree.ts";

describe("shortText", () => {
    it("keeps a short text as it is", () => {
        assert.equal(shortText("Søknad om tillatelse", 40), "Søknad om tillatelse");
    });

    it("puts the text on one line", () => {
        assert.equal(shortText("  First line\n   second\tline ", 40), "First line second line");
    });

    it("cuts a long text to the limit with an ellipsis", () => {
        const short = shortText("Opplysninger om tiltakshaver og ansvarlig søker", 20);
        assert.equal(short, "Opplysninger om til…");
        assert.equal(short.length, 20);
    });
});

describe("describeSource", () => {
    it("names the package version when it is known", () => {
        assert.equal(describeSource({ language: "nb", value: "x", source: "package" }, "17.15.0"), "From the components package 17.15.0");
        assert.equal(describeSource({ language: "nb", value: "x", source: "package" }, undefined), "From the components package");
    });

    it("tells an app text apart from one that repeats or replaces the package's", () => {
        assert.equal(describeSource({ language: "nb", value: "x", source: "app" }, "1.0.0"), "From the app");
        assert.equal(
            describeSource({ language: "nb", value: "x", source: "app", packageValue: "x" }, "1.0.0"),
            "From the app, same as the package 1.0.0"
        );
        assert.equal(
            describeSource({ language: "nb", value: "x", source: "app", packageValue: "y" }, "1.0.0"),
            "From the app, replaces the package 1.0.0"
        );
    });
});

describe("shortSource", () => {
    it("names the package by its version, and an app text by how it compares with the package's", () => {
        const app = (packageValue?: string) => ({
            language: "nb",
            value: "x",
            source: "app" as const,
            ...(packageValue === undefined ? {} : { packageValue })
        });
        assert.equal(shortSource({ language: "nb", value: "x", source: "package" }, "17.15.0"), "v17.15.0");
        assert.equal(shortSource(app(), "17.15.0"), "App");
        assert.equal(shortSource(app("x"), "17.15.0"), "App, same as v17.15.0");
        assert.equal(shortSource(app("y"), "17.15.0"), "App, replaces v17.15.0");
    });

    it("says package where the version is not known", () => {
        assert.equal(shortSource({ language: "nb", value: "x", source: "package" }, undefined), "Package");
        assert.equal(shortSource({ language: "nb", value: "x", source: "app", packageValue: "x" }, undefined), "App, same as package");
        assert.equal(shortSource({ language: "nb", value: "x", source: "app", packageValue: "y" }, undefined), "App, replaces package");
    });
});

describe("hoverMarkdown", () => {
    it("lists each language's text and source in a table", () => {
        const markdown = hoverMarkdown(
            {
                id: "resource.title",
                values: [
                    { language: "nb", value: "Tittel | med strek", source: "app", packageValue: "Gammel" },
                    { language: "en", value: "", source: "package" }
                ]
            },
            "17.15.0"
        );
        assert.equal(
            markdown,
            [
                "**resource.title**",
                "",
                "| Language | Text | Source |",
                "| --- | --- | --- |",
                "| Bokmål | Tittel \\| med strek<br>Package: Gammel | App, replaces v17.15.0 |",
                "| English | _(empty)_ | v17.15.0 |"
            ].join("\n")
        );
    });

    it("escapes Markdown and HTML in texts and keeps line breaks", () => {
        const markdown = hoverMarkdown({ id: "a_b.c", values: [{ language: "nn", value: "<b>*x*</b>\nnext", source: "app" }] }, undefined);
        assert.match(markdown, /^\*\*a\\_b\.c\*\*/);
        assert.match(markdown, /\| Nynorsk \| \\<b\\>\\\*x\\\*\\<\/b\\><br>next \| App \|/);
    });

    it("escapes a backslash so it cannot unescape the pipe after it", () => {
        const markdown = hoverMarkdown({ id: "a", values: [{ language: "nb", value: "C:\\|x", source: "app" }] }, undefined);
        assert.ok(markdown.includes("| Bokmål | C:\\\\\\|x | App |"), markdown);
    });
});

describe("unknownPathMessage", () => {
    it("names the path and the data model", () => {
        assert.equal(unknownPathMessage("a.b", "Main"), '"a.b" is not in the Main data model, so the component has nothing to read there.');
    });
});

describe("unusedEntryMessage", () => {
    it("says nothing uses the id, and where it looked", () => {
        assert.equal(
            unusedEntryMessage("app.old"),
            'Nothing uses "app.old": no layout, footer, option list or process of the app names it, and Altinn does not read it.'
        );
    });
});

describe("duplicateMessage and usePackageIdTitle", () => {
    it("names each package id, and says when other files name the id too", () => {
        assert.equal(
            duplicateMessage("app.roof", ["pkg.roof"], false),
            'The components package has the same text as "app.roof" under "pkg.roof", so the app can use the package\'s id and remove its own text.'
        );
        assert.equal(
            duplicateMessage("app.roof", ["pkg.a", "pkg.b", "pkg.c"], true),
            'The components package has the same text as "app.roof" under "pkg.a", "pkg.b" or "pkg.c", so the app can use the package\'s id and remove its own text. The footer, an option list or the process names it too, so change those by hand.'
        );
        assert.equal(usePackageIdTitle("app.roof", "pkg.roof"), 'Use the package\'s "pkg.roof" instead of "app.roof"');
    });
});

describe("componentLines and componentMarkdown", () => {
    const texts = buildAppTexts({
        appFiles: [],
        packageFiles: [{ language: "nb", path: "/p", text: JSON.stringify({ resources: [{ id: "resource.a.title", value: "Adresse" }] }) }]
    });
    const hover = {
        tagName: "custom-a",
        bindings: ["Required: data"],
        resourceKeys: [
            { key: "title", defaultId: "resource.a.title" },
            { key: "emptyFieldText", defaultId: null }
        ],
        documentationUrl: "https://example.test/#component-custom-a"
    };

    it("lists the bindings, the text keys with their defaults' texts, and the link, as lines", () => {
        assert.deepEqual(componentLines(hover, texts, "nb"), [
            "Data model bindings:",
            "  Required: data",
            "Text keys (resourceBindings) and their defaults:",
            '  title: "resource.a.title", Adresse',
            "  emptyFieldText: no default",
            "Documentation and example: https://example.test/#component-custom-a"
        ]);
        assert.deepEqual(componentLines({ tagName: "custom-b", resourceKeys: [], documentationUrl: "u" }, texts, "nb"), [
            "Reads no text keys.",
            "Documentation and example: u"
        ]);
    });

    it("as Markdown, with the tag name as heading and a link", () => {
        assert.equal(
            componentMarkdown(hover, texts, "nb"),
            [
                "**custom-a**",
                "Data model bindings:\n\n- Required: data",
                'Text keys (resourceBindings) and their defaults:\n\n- title: "resource.a.title", Adresse\n- emptyFieldText: no default',
                "[Documentation and example](https://example.test/#component-custom-a)"
            ].join("\n\n")
        );
        assert.equal(
            componentMarkdown({ tagName: "custom-b", resourceKeys: [], documentationUrl: "u" }, texts, "nb"),
            "**custom-b**\n\nReads no text keys.\n\n[Documentation and example](u)"
        );
    });
});

describe("nearMatchMessage", () => {
    it("names each close package id with its text, shortened", () => {
        assert.equal(
            nearMatchMessage("app.title", "nb", [{ packageId: "pkg.title", text: "Søknad om tiltak" }]),
            'The components package has a Bokmål text close to "app.title" under "pkg.title" ("Søknad om tiltak"). If one of them says what you mean, the layouts can use the package\'s id instead.'
        );
        const long = "a".repeat(70);
        assert.equal(
            nearMatchMessage("app.x", "en", [
                { packageId: "pkg.a", text: "A" },
                { packageId: "pkg.b", text: long }
            ]),
            `The components package has a English text close to "app.x" under "pkg.a" ("A") or "pkg.b" ("${"a".repeat(59)}…"). If one of them says what you mean, the layouts can use the package's id instead.`
        );
    });
});

describe("entryUsageMessage and entryHoverMarkdown", () => {
    it("says how many layouts name the id, and which, or that none does", () => {
        assert.equal(entryUsageMessage([]), "No layout of the app names it.");
        assert.equal(entryUsageMessage(["Page.json (form)"]), "Named in 1 layout: Page.json (form).");
        assert.equal(entryUsageMessage(["A.json (form)", "B.json"]), "Named in 2 layouts: A.json (form), B.json.");
    });

    it("puts the line under the same table a layout's hover has, escaped", () => {
        const info = { id: "app.title", values: [{ language: "nb", value: "Tittel", source: "app" as const }] };
        const markdown = entryHoverMarkdown(info, ["Side_1.json (form)"], "17.15.0");
        assert.ok(markdown.startsWith(hoverMarkdown(info, "17.15.0")));
        assert.ok(markdown.endsWith("\n\nNamed in 1 layout: Side\\_1.json (form)."), markdown);
    });
});

describe("textRows", () => {
    it("gives the hover's rows as plain text, with the package's text only where the app replaces it", () => {
        const rows = textRows(
            {
                id: "resource.title",
                values: [
                    { language: "nb", value: "Ny", source: "app", packageValue: "Gammel" },
                    { language: "nn", value: "Same", source: "app", packageValue: "Same" },
                    { language: "en", value: "", source: "package" }
                ]
            },
            "17.15.0"
        );
        assert.deepEqual(rows, [
            { language: "Bokmål", text: "Ny", packageText: "Gammel", source: "App, replaces v17.15.0" },
            { language: "Nynorsk", text: "Same", source: "App, same as v17.15.0" },
            { language: "English", text: "", source: "v17.15.0" }
        ]);
    });
});

describe("completionEntry", () => {
    const resources = (language: string, entries: Record<string, string>) => ({
        language,
        path: `resource.${language}.json`,
        text: JSON.stringify({ language, resources: Object.entries(entries).map(([id, value]) => ({ id, value })) })
    });
    const texts = buildAppTexts({
        appFiles: [resources("nb", { "app.long": `Lang ${"tekst ".repeat(20)}`, "app.empty": "" }), resources("en", { "app.long": "Long" })],
        packageFiles: [],
        packageVersion: "17.15.0"
    });

    it("leads with the preview language's text, shortened, and finds the row by id or text", () => {
        const entry = completionEntry(texts, "app.long", "en");
        assert.equal(entry.text, "Long");
        assert.equal(entry.filterText, "app.long Long");
        assert.equal(entry.detail, "English: From the app");
        assert.equal(entry.info?.id, "app.long");
        assert.ok(completionEntry(texts, "app.long", "nb").text.length <= 60);
    });

    it("shows an empty text as such, and the id where there is no text", () => {
        assert.equal(completionEntry(texts, "app.empty", "nb").text, "(empty)");
        assert.deepEqual(completionEntry(texts, "app.unknown", "nb"), { id: "app.unknown", text: "app.unknown", filterText: "app.unknown" });
    });
});

describe("inlinePreviews", () => {
    const texts = buildAppTexts({
        appFiles: [
            {
                language: "nb",
                path: "resource.nb.json",
                text: JSON.stringify({
                    language: "nb",
                    resources: [
                        { id: "a.b", value: "En ganske lang tekst her" },
                        { id: "a.empty", value: "" }
                    ]
                })
            }
        ],
        packageFiles: [],
        packageVersion: "17.15.0"
    });
    const layout = JSON.stringify({ resourceBindings: { x: "a.b", y: "a.unknown", z: "a.empty" } });
    const references = findReferences(parseJsonTree(layout));

    it("puts each known id's shortened text after its closing quote, with the table and what is shown as tooltip", () => {
        const previews = inlinePreviews(references, texts, "nb", 12);
        assert.deepEqual(
            previews.map((preview) => preview.label),
            ["En ganske l…", "(empty)"]
        );
        assert.equal(layout.slice(0, previews[0]?.offset).endsWith('"a.b"'), true);
        assert.equal(layout.slice(0, previews[1]?.offset).endsWith('"a.empty"'), true);
        assert.match(previews[0]?.tooltip ?? "", /^\*\*a\.b\*\*[\s\S]*\n\nShown: nb, from the app$/);
    });

    it("keeps to the visible part and never cuts below ten characters", () => {
        const end = layout.indexOf('"a.b"') + 5;
        assert.equal(inlinePreviews(references, texts, "nb", 40, { start: end + 1, end: layout.length }).length, 1);
        assert.equal(inlinePreviews(references, texts, "nb", 3)[0]?.label, "En ganske…");
    });
});

describe("missingMessage and languageName", () => {
    it("say what is missing and name the three app languages", () => {
        assert.match(missingMessage("resource.x"), /^"resource\.x" is not in the app's texts or in the components package/);
        assert.deepEqual(["nb", "nn", "en", "se"].map(languageName), ["Bokmål", "Nynorsk", "English", "se"]);
    });
});

describe("bindingKeyHover and bindingKeyMarkdown", () => {
    const resources = (language: string, entries: Record<string, string>) => ({
        language,
        path: `resource.${language}.json`,
        text: JSON.stringify({ language, resources: Object.entries(entries).map(([id, value]) => ({ id, value })) })
    });
    const texts = buildAppTexts({
        appFiles: [
            resources("nb", { "resource.default": "Standardtittel", "resource.group.title": "Adresse", "resource.blank": "" }),
            resources("en", { "resource.default": "Default title" })
        ],
        packageFiles: [],
        packageVersion: "17.16.3"
    });
    const key = (path: string, value?: string): BindingKey => ({
        tagName: "custom-address",
        path,
        node: { type: "string", offset: 0, length: 0, value: path, closed: true },
        ...(value === undefined ? {} : { value: { type: "string", offset: 0, length: 0, value, closed: true } })
    });

    it("shows a key's default id with its texts in every language", () => {
        const hover = bindingKeyHover(key("title", "resource.mine"), { kind: "key", defaultId: "resource.default" }, texts, "nb");
        assert.deepEqual(hover.notes, ['Default: "resource.default".']);
        assert.equal(hover.defaultInfo?.id, "resource.default");
        assert.equal(
            bindingKeyMarkdown(hover, "17.16.3"),
            ["**title** in custom-address", 'Default: "resource.default".', hoverMarkdown(hover.defaultInfo!, "17.16.3")].join("\n\n")
        );
    });

    it("says a key set to its own default can be removed", () => {
        const hover = bindingKeyHover(key("title", "resource.default"), { kind: "key", defaultId: "resource.default" }, texts, "nb");
        assert.deepEqual(hover.notes, ['Default: "resource.default".', "The layout sets the default id, so this line can be removed."]);
    });

    it("says when a key has no default, or a default neither source has", () => {
        assert.deepEqual(bindingKeyHover(key("emptyFieldText"), { kind: "key", defaultId: null }, texts, "nb").notes, [
            "No default: the component shows no text for it unless the layout sets one."
        ]);
        const missing = bindingKeyHover(key("title"), { kind: "key", defaultId: "resource.gone" }, texts, "nb");
        assert.deepEqual(missing.notes, ['Default: "resource.gone", which is not in the app\'s texts or in the components package.']);
        assert.equal(missing.defaultInfo, undefined);
        assert.match(
            bindingKeyMarkdown(bindingKeyHover(key("title"), { kind: "key", defaultId: "resource.my_title" }, texts, "nb"), undefined),
            /Default: "resource\.my\\_title", which/
        );
    });

    it("lists a group's keys with each default's text in the preview language, as a Markdown list", () => {
        const hover = bindingKeyHover(
            key("adresse"),
            {
                kind: "group",
                keys: [
                    { key: "title", defaultId: "resource.default" },
                    { key: "emptyFieldText", defaultId: null },
                    { key: "other", defaultId: "resource.gone" },
                    { key: "blank", defaultId: "resource.blank" }
                ]
            },
            texts,
            "en"
        );
        assert.deepEqual(hover.groupKeys, [
            'title: "resource.default", Default title',
            "emptyFieldText: no default",
            'other: "resource.gone"',
            'blank: "resource.blank", (empty)'
        ]);
        assert.match(bindingKeyMarkdown(hover, undefined), /\n\n- title: "resource\.default", Default title\n- emptyFieldText: no default\n- other/);
    });

    it("says the component does not read a key, and escapes Markdown in names", () => {
        const hover = bindingKeyHover(key("odd_name"), { kind: "unread" }, texts, "nb");
        assert.deepEqual(hover.notes, ["custom-address does not read this key, so it has no effect."]);
        assert.equal(hover.groupKeys.length, 0);
        assert.match(bindingKeyMarkdown(hover, undefined), /^\*\*odd\\_name\*\* in custom-address\n\ncustom-address does not read/);
    });
});

describe("untranslatedMessage", () => {
    it("names the missing languages, joined with or", () => {
        assert.equal(untranslatedMessage("a.b", ["nn"]), '"a.b" has no Nynorsk text, in the app or in the components package.');
        assert.equal(untranslatedMessage("a.b", ["nn", "en"]), '"a.b" has no Nynorsk or English text, in the app or in the components package.');
        assert.equal(
            untranslatedMessage("a.b", ["nb", "nn", "se"]),
            '"a.b" has no Bokmål, Nynorsk or se text, in the app or in the components package.'
        );
    });
});

describe("copiedMessage", () => {
    it("names the languages, joined with and, in the singular or plural", () => {
        assert.equal(
            copiedMessage("a.b", ["nb"]),
            `The app's Bokmål text for "a.b" is the same as the components package's, so the app's copy can be removed from its resource file.`
        );
        assert.match(copiedMessage("a.b", ["nb", "nn"]), /^The app's Bokmål and Nynorsk texts for "a\.b" are the same/);
        assert.equal(
            copiedMessage("a.b", ["nb", "nn", "en"]),
            `The app's Bokmål, Nynorsk and English texts for "a.b" are the same as the components package's, so the app's copy can be removed from its resource files.`
        );
    });
});

describe("bindingEntries", () => {
    const node = { type: "string" as const, offset: 0, length: 2, value: "", closed: true };
    const model = { dataType: "Main", paths: Array.from({ length: 11 }, (_, index) => ({ path: `p${index}`, type: "string" })) };

    it("lists the model's paths with their types, keeping the model's order", () => {
        const rows = bindingEntries({ node, kind: "field" }, model, ["Main"]);
        assert.deepEqual(rows[0], { label: "p0", description: "string", sortText: "00" });
        assert.equal(rows[10]?.sortText, "10");
        assert.deepEqual(bindingEntries({ node, kind: "field" }, undefined, ["Main"]), []);
    });

    it("lists the app's data types inside an object binding's dataType", () => {
        assert.deepEqual(bindingEntries({ node, kind: "dataType" }, model, ["Main", "Other"]), [
            { label: "Main", description: "data model", sortText: "0" },
            { label: "Other", description: "data model", sortText: "1" }
        ]);
    });
});
