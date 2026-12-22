import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { TextUseSources, TextUses } from "./unusedTexts.ts";
import { findTextUses, findUnusedEntries, parseTextUsageRules } from "./unusedTexts.ts";
import { buildAppTexts } from "./appTexts.ts";

const RULES_TEXT = JSON.stringify({
    answeredByAltinn: ["appName", "general.back"],
    formDataResourceIdPatterns: { "custom-grouplist-utfall-svar-type": "^resource\\.utfallSvar\\.[^.]+\\.header$" }
});

function resourceFile(language: string, entries: [string, string][]): string {
    return JSON.stringify({ language, resources: entries.map(([id, value]) => ({ id, value })) }, null, 4);
}

function noUses(overrides: Partial<TextUses> = {}): TextUses {
    return { named: new Set(), pageNames: new Set(), tagNames: new Set(), complete: true, ...overrides };
}

describe("parseTextUsageRules", () => {
    it("reads the answered ids and compiles the patterns, by lower case tag name", () => {
        const rules = parseTextUsageRules(
            JSON.stringify({ answeredByAltinn: ["appName"], formDataResourceIdPatterns: { "Custom-Grouplist": "^a\\.b$", broken: "(", notText: 3 } })
        );
        assert.deepEqual([...(rules?.answeredByAltinn ?? [])], ["appName"]);
        assert.deepEqual([...(rules?.formDataResourceIdPatterns.keys() ?? [])], ["custom-grouplist"]);
        assert.equal(rules?.formDataResourceIdPatterns.get("custom-grouplist")?.test("a.b"), true);
        assert.equal(rules?.formDataResourceIdPatterns.get("custom-grouplist")?.test("aXb"), false);
    });

    it("refuses a file that is not JSON of that shape", () => {
        for (const text of [
            "{",
            "[]",
            "null",
            JSON.stringify({ formDataResourceIdPatterns: {} }),
            JSON.stringify({ answeredByAltinn: ["a", 1], formDataResourceIdPatterns: {} }),
            JSON.stringify({ answeredByAltinn: [] }),
            JSON.stringify({ answeredByAltinn: [], formDataResourceIdPatterns: [] })
        ]) {
            assert.equal(parseTextUsageRules(text), undefined, text);
        }
    });
});

describe("findTextUses", () => {
    const file = (text: string) => ({ path: "/app/App/file", text });

    it("finds the ids layouts name in bindings, expressions, inline options, column headers and tabs, the page names and the placed tag names", () => {
        const layout = JSON.stringify({
            data: {
                layout: [
                    { id: "a", type: "Custom", tagName: "Custom-Header-Text", resourceBindings: { title: "resource.bound" } },
                    { id: "b", type: "Header", textResourceBindings: { title: ["text", "resource.expression"] } },
                    {
                        id: "c",
                        type: "RadioButtons",
                        options: [
                            { label: "option.label", description: "option.description", helpText: "option.help", value: "x" },
                            "skip",
                            { label: "" }
                        ]
                    },
                    { id: "d", type: "Subform", tableColumns: [{ headerContent: "column.header", cellContent: { query: "column.query" } }] },
                    { id: "e", type: "Tabs", tabs: [{ id: "tab.id", title: "tab.title", children: [] }] }
                ]
            }
        });
        const uses = findTextUses({ layouts: [{ path: "/app/App/ui/form/layouts/Summary.JSON", text: layout }], optionLists: [] });
        assert.deepEqual([...uses.named].sort(), [
            "column.header",
            "option.description",
            "option.help",
            "option.label",
            "resource.bound",
            "resource.expression",
            "tab.title"
        ]);
        assert.deepEqual([...uses.pageNames], ["Summary"]);
        assert.deepEqual([...uses.tagNames], ["custom-header-text"]);
    });

    it("finds the ids the footer, the option lists and the process name", () => {
        const sources: TextUseSources = {
            layouts: [],
            footer: file(JSON.stringify({ footer: [{ type: "Email", title: "footer.title", target: "footer.target" }, "skip", null] })),
            optionLists: [
                file(JSON.stringify([{ value: "list.value", label: "list.label", description: "list.description", helpText: "list.help" }])),
                file("{")
            ],
            process: file(
                "<bpmn:extensionElements><altinn:filenameTextResourceKey> pdf.name </altinn:filenameTextResourceKey><filenameTextResourceKey>pdf.plain</filenameTextResourceKey></bpmn:extensionElements>"
            )
        };
        assert.deepEqual([...findTextUses(sources).named].sort(), [
            "footer.target",
            "footer.title",
            "list.description",
            "list.help",
            "list.label",
            "pdf.name",
            "pdf.plain"
        ]);
    });

    it("skips files that are not valid JSON, and a footer without a list", () => {
        const uses = findTextUses({
            layouts: [{ path: "/app/App/ui/layouts/Page.json", text: "{" }],
            footer: file(JSON.stringify({ footer: {} })),
            optionLists: []
        });
        assert.deepEqual([...uses.named], []);
        assert.deepEqual([...uses.pageNames], ["Page"]);
    });

    it("is complete only while the layouts, the footer and the option lists are all valid JSON", () => {
        const complete = (sources: Partial<TextUseSources>) => findTextUses({ layouts: [], optionLists: [], ...sources }).complete;
        assert.equal(complete({}), true);
        assert.equal(complete({ layouts: [file("{}")], optionLists: [file("[]")], footer: file("{}"), process: file("<bpmn />") }), true);
        assert.equal(complete({ layouts: [file("{}"), file("{")] }), false);
        assert.equal(complete({ optionLists: [file("[]"), file("[")] }), false);
        assert.equal(complete({ footer: file("{") }), false);
    });
});

describe("findUnusedEntries", () => {
    const rules = parseTextUsageRules(RULES_TEXT)!;
    const appFile = resourceFile("nb", [
        ["app.unused", "Ubrukt"],
        ["app.named", "Brukt"],
        ["appName", "Appens navn"],
        ["Summary", "Oppsummering"],
        ["resource.utfallSvar.ja.header", "Ja"],
        ["resource.package", "Overstyrt"]
    ]);
    const texts = buildAppTexts({
        appFiles: [{ language: "nb", path: "/app/App/config/texts/resource.nb.json", text: appFile }],
        packageFiles: [{ language: "nb", path: "/package/resource.nb.json", text: resourceFile("nb", [["resource.package", "Pakkens"]]) }]
    });
    const ids = (uses: TextUses): string[] => findUnusedEntries(appFile, texts, rules, uses).map((node) => node.value);

    it("hints at an id nothing uses, and leaves out the package's ids, named ids, Altinn's ids and page names", () => {
        assert.deepEqual(ids(noUses({ named: new Set(["app.named"]), pageNames: new Set(["Summary"]) })), [
            "app.unused",
            "resource.utfallSvar.ja.header"
        ]);
    });

    it("counts ids built from the form data only in an app that places that component", () => {
        assert.deepEqual(ids(noUses({ tagNames: new Set(["custom-grouplist-utfall-svar-type"]) })), ["app.unused", "app.named", "Summary"]);
    });

    it("hints at nothing while not every use is known", () => {
        assert.deepEqual(ids(noUses({ complete: false })), []);
    });

    it("hints at nothing in a file that is not valid JSON", () => {
        assert.deepEqual(findUnusedEntries("{", texts, rules, noUses()), []);
    });

    it("leaves out an id the package has only in another language", () => {
        const nn = resourceFile("nn", [["shared.id", "Nynorsk"]]);
        const both = buildAppTexts({
            appFiles: [
                { language: "nb", path: "/app/App/config/texts/resource.nb.json", text: resourceFile("nb", [["shared.id", "Bokmål"]]) },
                { language: "nn", path: "/app/App/config/texts/resource.nn.json", text: nn }
            ],
            packageFiles: [
                { language: "nb", path: "/package/resource.nb.json", text: resourceFile("nb", [["other.id", "Annen"]]) },
                { language: "nn", path: "/package/resource.nn.json", text: nn }
            ]
        });
        assert.deepEqual(findUnusedEntries(resourceFile("nb", [["shared.id", "Bokmål"]]), both, rules, noUses()), []);

        const nbOnly = buildAppTexts({
            appFiles: [
                { language: "nb", path: "/app/App/config/texts/resource.nb.json", text: resourceFile("nb", [["shared.id", "Bokmål"]]) },
                { language: "nn", path: "/app/App/config/texts/resource.nn.json", text: resourceFile("nn", []) }
            ],
            packageFiles: [{ language: "nn", path: "/package/resource.nn.json", text: nn }]
        });
        assert.deepEqual(findUnusedEntries(resourceFile("nb", [["shared.id", "Bokmål"]]), nbOnly, rules, noUses()), []);
    });
});
