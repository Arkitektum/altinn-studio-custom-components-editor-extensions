import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { duplicateEntryIds, findPackageDuplicates, planUsePackageId, usePackageIdEdits } from "./packageDuplicates.ts";
import type { TextEdit } from "./rename.ts";
import type { TextUseSources } from "./unusedTexts.ts";
import { buildAppTexts } from "./appTexts.ts";
import { parseTextUsageRules } from "./unusedTexts.ts";

function resourceFile(language: string, entries: [string, string][]): string {
    return JSON.stringify({ language, resources: entries.map(([id, value]) => ({ id, value })) }, null, 4);
}

function texts(app: Record<string, [string, string][]>, pkg: Record<string, [string, string][]>) {
    return buildAppTexts({
        appFiles: Object.entries(app).map(([language, entries]) => ({
            language,
            path: `/app/resource.${language}.json`,
            text: resourceFile(language, entries)
        })),
        packageFiles: Object.entries(pkg).map(([language, entries]) => ({
            language,
            path: `/pkg/resource.${language}.json`,
            text: resourceFile(language, entries)
        }))
    });
}

const rules = parseTextUsageRules(
    JSON.stringify({ answeredByAltinn: ["app.name"], formDataResourceIdPatterns: { "custom-placed": "^form\\.[^.]+\\.title$" } })
)!;

function layout(...ids: string[]): string {
    return JSON.stringify(
        {
            data: { layout: ids.map((id, index) => ({ id: `c${index}`, type: "Custom", tagName: "custom-placed", resourceBindings: { title: id } })) }
        },
        null,
        4
    );
}

function apply(text: string, edits: TextEdit[]): string {
    return [...edits]
        .sort((a, b) => b.offset - a.offset)
        .reduce((result, edit) => result.slice(0, edit.offset) + edit.newText + result.slice(edit.offset + edit.length), text);
}

describe("findPackageDuplicates", () => {
    it("finds an app-only id whose every text is a package id's, with each such package id", () => {
        const found = findPackageDuplicates(
            texts(
                {
                    nb: [
                        ["app.roof", "Tak"],
                        ["app.wall", "Vegg"]
                    ],
                    en: [
                        ["app.roof", "Roof"],
                        ["app.wall", "Wall"]
                    ]
                },
                {
                    nb: [
                        ["pkg.roof", "Tak"],
                        ["pkg.roof2", "Tak"],
                        ["pkg.roofNb", "Tak"],
                        ["pkg.wall", "Vegg"]
                    ],
                    en: [
                        ["pkg.roof", "Roof"],
                        ["pkg.roof2", "Roof"],
                        ["pkg.roofNb", "Ceiling"],
                        ["pkg.wall", "Wall of"]
                    ]
                }
            )
        );
        assert.deepEqual(
            [...found.values()],
            [{ id: "app.roof", packageIds: ["pkg.roof", "pkg.roof2"], replaceable: false, namedOutsideLayouts: false }]
        );
    });

    it("needs the package id's text only in the languages the app has the id in", () => {
        const found = findPackageDuplicates(texts({ nb: [["app.roof", "Tak"]], en: [] }, { nb: [["pkg.roof", "Tak"]], en: [["pkg.roof", "Roof"]] }));
        assert.deepEqual([...found.keys()], ["app.roof"]);
        const missing = findPackageDuplicates(texts({ nb: [["app.roof", "Tak"]], en: [["app.roof", "Roof"]] }, { nb: [["pkg.roof", "Tak"]] }));
        assert.deepEqual([...missing.keys()], []);
    });

    it("compares with what a package id shows, so an app replacement of it counts and its package text does not", () => {
        const replaced = texts(
            {
                nb: [
                    ["app.roof", "Tak"],
                    ["pkg.roof", "Taket"]
                ]
            },
            {
                nb: [
                    ["pkg.roof", "Tak"],
                    ["pkg.top", "Taket"]
                ]
            }
        );
        assert.deepEqual([...findPackageDuplicates(replaced).keys()], []);
        const viaReplacement = texts(
            {
                nb: [
                    ["app.top", "Taket"],
                    ["pkg.roof", "Taket"]
                ]
            },
            { nb: [["pkg.roof", "Tak"]] }
        );
        assert.deepEqual(findPackageDuplicates(viaReplacement).get("app.top")?.packageIds, ["pkg.roof"]);
    });

    it("leaves out ids the package has, empty texts and ids with no match", () => {
        const found = findPackageDuplicates(
            texts(
                {
                    nb: [
                        ["pkg.roof", "Tak"],
                        ["app.empty", ""],
                        ["app.other", "Annet"]
                    ]
                },
                {
                    nb: [
                        ["pkg.roof", "Tak"],
                        ["pkg.empty", ""]
                    ]
                }
            )
        );
        assert.deepEqual([...found.keys()], []);
    });

    it("with the package's rules, leaves out ids the app cannot switch and marks the rest replaceable", () => {
        const app = texts(
            {
                nb: [
                    ["app.name", "Tak"],
                    ["Side1", "Tak"],
                    ["form.a.title", "Tak"],
                    ["app.footer", "Tak"],
                    ["app.layout", "Tak"]
                ]
            },
            { nb: [["pkg.roof", "Tak"]] }
        );
        const sources: TextUseSources = {
            layouts: [{ path: "/app/ui/form/layouts/Side1.json", text: layout("app.layout", "app.footer") }],
            footer: { path: "/app/ui/footer.json", text: JSON.stringify({ footer: [{ type: "Text", title: "app.footer" }] }) },
            optionLists: []
        };
        const found = findPackageDuplicates(app, rules, sources);
        assert.deepEqual(
            [...found.values()],
            [
                { id: "app.footer", packageIds: ["pkg.roof"], replaceable: false, namedOutsideLayouts: true },
                { id: "app.layout", packageIds: ["pkg.roof"], replaceable: true, namedOutsideLayouts: false }
            ]
        );
        // Without the rules, nothing can be told apart, so all are hinted and none is replaceable.
        const unruled = findPackageDuplicates(app, undefined, sources);
        assert.equal(unruled.size, 5);
        assert.ok([...unruled.values()].every((duplicate) => !duplicate.replaceable));
    });

    it("marks nothing replaceable while a layout is not valid JSON, since a use after the error is not seen", () => {
        const app = texts({ nb: [["app.layout", "Tak"]] }, { nb: [["pkg.roof", "Tak"]] });
        const page = (text: string) => ({ path: "/app/ui/form/layouts/Side1.json", text });
        const broken = layout("app.layout").replace("{", "{ , ");
        const replaceable = (...layouts: { path: string; text: string }[]) =>
            findPackageDuplicates(app, rules, { layouts, optionLists: [] }).get("app.layout")?.replaceable;
        assert.equal(replaceable(page(layout("app.layout"))), true);
        assert.equal(replaceable(page(layout("app.layout")), page(broken)), false);
    });

    it("marks nothing replaceable while the footer or an option list is not valid JSON", () => {
        const app = texts({ nb: [["app.layout", "Tak"]] }, { nb: [["pkg.roof", "Tak"]] });
        const layouts = [{ path: "/app/ui/form/layouts/Side1.json", text: layout("app.layout") }];
        const replaceable = (sources: Partial<TextUseSources>) =>
            findPackageDuplicates(app, rules, { layouts, optionLists: [], ...sources }).get("app.layout")?.replaceable;
        const list = (text: string) => ({ path: "/app/options/list.json", text });
        assert.equal(replaceable({ optionLists: [list("[]")], footer: { path: "/app/ui/footer.json", text: "{}" } }), true);
        assert.equal(replaceable({ optionLists: [list("[]"), list('[ , { "label": "app.layout" }]')] }), false);
        assert.equal(replaceable({ footer: { path: "/app/ui/footer.json", text: '{ , "footer": [] }' } }), false);
    });
});

describe("duplicateEntryIds", () => {
    it("lists the entries whose id has a duplicate, in file order, every entry of it", () => {
        const text = resourceFile("nb", [
            ["b", "x"],
            ["a", "y"],
            ["b", "z"]
        ]);
        const duplicates = new Map([["b", { id: "b", packageIds: ["p.b"], replaceable: true, namedOutsideLayouts: false }]]);
        assert.deepEqual(
            duplicateEntryIds(text, duplicates).map((node) => [node.value, text.slice(node.offset, node.offset + node.length)]),
            [
                ["b", '"b"'],
                ["b", '"b"']
            ]
        );
    });
});

describe("usePackageIdEdits", () => {
    it("switches each layout reference to the package id and removes the id's entries, leaving files without either out", () => {
        const page = layout("app.roof", "app.wall", "app.roof");
        const other = layout("app.wall");
        const nb = resourceFile("nb", [
            ["app.wall", "Vegg"],
            ["app.roof", "Tak"]
        ]);
        const en = resourceFile("en", [["app.roof", "Roof"]]);
        const files = usePackageIdEdits(
            "app.roof",
            "pkg.roof",
            [
                { path: "/page.json", text: page },
                { path: "/other.json", text: other }
            ],
            [
                { path: "/nb.json", text: nb },
                { path: "/en.json", text: en }
            ]
        );
        assert.deepEqual(
            files.map((file) => file.path),
            ["/page.json", "/nb.json", "/en.json"]
        );
        assert.equal(apply(page, files[0]!.edits), layout("pkg.roof", "app.wall", "pkg.roof"));
        assert.deepEqual(JSON.parse(apply(nb, files[1]!.edits)), JSON.parse(resourceFile("nb", [["app.wall", "Vegg"]])));
        assert.deepEqual(JSON.parse(apply(en, files[2]!.edits)).resources, []);
    });
});

describe("usePackageIdEdits with options in a layout", () => {
    it("switches an option's label too, which would otherwise name the removed entry", () => {
        const page = (id: string) =>
            JSON.stringify({
                data: { layout: [{ id: "r", type: "RadioButtons", textResourceBindings: { title: id }, options: [{ value: "1", label: id }] }] }
            });
        const files = usePackageIdEdits("app.yes", "pkg.yes", [{ path: "/page.json", text: page("app.yes") }], []);
        assert.equal(apply(page("app.yes"), files[0]!.edits), page("pkg.yes"));
    });
});

describe("planUsePackageId", () => {
    it("edits the app's own resource file in each of its languages", () => {
        const app = texts({ nb: [["app.roof", "Tak"]], en: [["app.roof", "Roof"]] }, { nb: [["pkg.roof", "Tak"]] });
        const files: Record<string, string> = { "/app/resource.nb.json": resourceFile("nb", [["app.roof", "Tak"]]) };
        const planned = planUsePackageId(app, [{ path: "/page.json", text: layout("app.roof") }], (path) => files[path], "app.roof", "pkg.roof");
        assert.deepEqual(
            planned.map((file) => file.path),
            ["/page.json", "/app/resource.nb.json"]
        );
    });
});
