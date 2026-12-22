import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { entryUsage, layoutLabel, layoutUsages, referenceIdInLayout, referenceIdInResourceFile, referenceLocations } from "./textUsages.ts";
import type { ResourceFile } from "./appTexts.ts";
import { buildAppTexts } from "./appTexts.ts";
import { parseJsonTree } from "./jsonTree.ts";

function file(origin: string, language: string, resources: Record<string, string>): ResourceFile {
    return {
        language,
        path: `/${origin}/resource.${language}.json`,
        text: JSON.stringify({ language, resources: Object.entries(resources).map(([id, value]) => ({ id, value })) }, null, 4)
    };
}

const appFiles = [file("app", "nb", { "app.title": "Tittel", "shared.text": "Appens" }), file("app", "en", { "app.title": "Title" })];
const packageFiles = [file("package", "nb", { "shared.text": "Pakkens" })];
const texts = buildAppTexts({ appFiles, packageFiles });
const readText = (path: string): string | undefined => [...appFiles, ...packageFiles].find((candidate) => candidate.path === path)?.text;

const first = {
    path: "/app/ui/form/layouts/A.json",
    text: JSON.stringify({
        data: {
            layout: [
                { id: "a", type: "Custom", resourceBindings: { title: "app.title", note: "app.title" } },
                { id: "b", type: "Header", textResourceBindings: { title: ["text", "app.title"] } },
                { id: "app.title", type: "Paragraph" }
            ]
        }
    })
};
const second = {
    path: "/app/ui/pdf/layouts/B.json",
    text: JSON.stringify({ data: { layout: [{ id: "c", type: "Paragraph", textResourceBindings: { title: "app.title" } }] } })
};

/** The quoted strings at the usages, which should each be the id. */
function quoted(usages: { text: string; offset: number; length: number }[]): string[] {
    return usages.map((usage) => usage.text.slice(usage.offset, usage.offset + usage.length));
}

describe("layoutUsages", () => {
    it("finds every reference in every layout, in layout order and then document order", () => {
        const usages = layoutUsages("app.title", [first, second]);
        assert.deepEqual(
            usages.map((usage) => usage.path),
            [first.path, first.path, first.path, second.path]
        );
        assert.deepEqual(quoted(usages), Array(4).fill('"app.title"'));
        const offsets = usages.filter((usage) => usage.path === first.path).map((usage) => usage.offset);
        assert.deepEqual(
            offsets,
            [...offsets].sort((a, b) => a - b)
        );
    });

    it("leaves out a component id that happens to be the same, and half-typed strings", () => {
        const componentId = first.text.indexOf('"id":"app.title"') + '"id":'.length;
        assert.ok(!layoutUsages("app.title", [first]).some((usage) => usage.offset === componentId));
        const halfTyped = { path: "/c.json", text: '{"data":{"layout":[{"resourceBindings":{"title":"app.title' };
        assert.deepEqual(layoutUsages("app.title", [halfTyped]), []);
    });
});

describe("layoutUsages in options", () => {
    const text = JSON.stringify({
        data: {
            layout: [
                {
                    id: "r",
                    type: "RadioButtons",
                    textResourceBindings: { title: "app.yes" },
                    options: [{ value: "app.yes", label: "app.yes", description: "app.yes", helpText: "app.yes" }]
                },
                { id: "c", type: "Custom", label: "app.yes", other: { options: [{ label: "app.yes" }] }, rows: [{ label: "app.yes" }] },
                { id: "d", type: "Dropdown", options: [{ label: ["equals", "app.yes", "app.yes"] }] }
            ]
        }
    });

    it("finds the texts of options written in a layout, but not their values or a label elsewhere", () => {
        const before = layoutUsages("app.yes", [{ path: "/a.json", text }]).map((usage) => /"(\w+)":$/.exec(text.slice(0, usage.offset))?.[1]);
        assert.deepEqual(before, ["title", "label", "description", "helpText"]);
    });
});

describe("layoutUsages in Altinn's own components", () => {
    /** The property names before each use of `app.id` in a layout with only this component. */
    const usedAt = (component: Record<string, unknown>) => {
        const text = JSON.stringify({ data: { layout: [component] } });
        return layoutUsages("app.id", [{ path: "/a.json", text }]).map((usage) => /"(\w+)":$/.exec(text.slice(0, usage.offset))?.[1]);
    };
    const id = "app.id";

    it("finds a subform's column headers, but not what its cells show", () => {
        const tableColumns = [
            { headerContent: "other.id", cellContent: { query: id } },
            { headerContent: id, cellContent: { query: id, default: id } }
        ];
        assert.deepEqual(usedAt({ id, type: "Subform", layoutSet: id, tableColumns }), ["headerContent"]);
    });

    it("finds the titles of tabs, but not their ids, icons or children", () => {
        assert.deepEqual(usedAt({ type: "Tabs", tabs: [{ id, title: id, icon: id, children: [id] }] }), ["title"]);
    });

    it("finds the texts of cards, but not their media or children", () => {
        const cards = [{ media: id, title: id, description: id, footer: id, children: [id] }];
        assert.deepEqual(usedAt({ type: "Cards", cards }), ["title", "description", "footer"]);
    });

    it("finds the headers of a table and a list, but not the fields they show", () => {
        assert.deepEqual(usedAt({ type: "SimpleTable", columns: [{ header: id, accessors: [id] }] }), ["header"]);
        assert.deepEqual(usedAt({ type: "List", tableHeaders: { name: id }, sortableColumns: [id] }), ["name"]);
    });

    it("finds the texts of grid cells, also in the rows around a repeating group", () => {
        const rows = [{ cells: [null, { component: id }, { labelFrom: id }, { text: id, help: id }] }];
        assert.deepEqual(usedAt({ type: "Grid", rows }), ["text", "help"]);
        assert.deepEqual(usedAt({ type: "RepeatingGroup", rowsBefore: rows, rowsAfter: rows }), ["text", "help", "text", "help"]);
    });

    it("finds the texts of options made from a repeating group, but not the group or the value", () => {
        const source = { group: id, value: id, label: id, description: id, helpText: id };
        assert.deepEqual(usedAt({ type: "Dropdown", source }), ["label", "description", "helpText"]);
    });

    it("finds none of them deeper in a component", () => {
        assert.deepEqual(usedAt({ type: "Custom", other: { tabs: [{ title: id }], tableHeaders: { name: id } } }), []);
    });
});

describe("referenceIdInLayout", () => {
    const tree = parseJsonTree(first.text);

    it("takes a reference, and a known id anywhere, as go to definition does", () => {
        assert.equal(referenceIdInLayout(tree, first.text.indexOf('"app.title"') + 2, texts), "app.title");
        // The component's own id is a known text id here, so find all references is offered on it too.
        assert.equal(referenceIdInLayout(tree, first.text.indexOf('"id":"app.title"') + 7, texts), "app.title");
    });

    it("takes an unknown id in a reference, so the uses of a typo can be found", () => {
        const typo = JSON.stringify({ data: { layout: [{ resourceBindings: { title: "app.titel" } }] } });
        assert.equal(referenceIdInLayout(parseJsonTree(typo), typo.indexOf('"app.titel"') + 2, texts), "app.titel");
    });

    it("takes nothing elsewhere", () => {
        assert.equal(referenceIdInLayout(tree, first.text.indexOf('"Custom"') + 2, texts), undefined);
        assert.equal(referenceIdInLayout(tree, first.text.indexOf('"resourceBindings"') + 2, texts), undefined);
    });
});

describe("referenceIdInResourceFile", () => {
    const text = appFiles[0]!.text;

    it("takes the id of the entry the caret is on", () => {
        assert.equal(referenceIdInResourceFile(text, text.indexOf('"shared.text"') + 3), "shared.text");
        assert.equal(referenceIdInResourceFile(text, text.indexOf('"app.title"')), "app.title");
    });

    it("takes nothing on a value, a key or in a file that is not valid JSON", () => {
        assert.equal(referenceIdInResourceFile(text, text.indexOf('"Tittel"') + 2), undefined);
        assert.equal(referenceIdInResourceFile(text, text.indexOf('"language"') + 2), undefined);
        const broken = text.slice(0, -3);
        assert.equal(referenceIdInResourceFile(broken, broken.indexOf('"app.title"') + 2), undefined);
    });
});

describe("referenceLocations", () => {
    it("lists the uses in the layouts, and with the declarations the entries first, preview language first", () => {
        const without = referenceLocations("app.title", texts, [first, second], { includeDeclaration: false, previewLanguage: "en", readText });
        assert.deepEqual(
            without.map((usage) => usage.path),
            [first.path, first.path, first.path, second.path]
        );
        const withDeclarations = referenceLocations("app.title", texts, [first, second], {
            includeDeclaration: true,
            previewLanguage: "en",
            readText
        });
        assert.deepEqual(
            withDeclarations.map((usage) => usage.path),
            ["/app/resource.en.json", "/app/resource.nb.json", first.path, first.path, first.path, second.path]
        );
        assert.deepEqual(quoted(withDeclarations.slice(0, 2)), ['"app.title"', '"app.title"']);
    });

    it("has no declarations for an unknown id, only its uses", () => {
        const typo = { path: "/t.json", text: JSON.stringify({ data: { layout: [{ resourceBindings: { title: "app.titel" } }] } }) };
        assert.deepEqual(
            referenceLocations("app.titel", texts, [typo], { includeDeclaration: true, previewLanguage: "nb", readText }).map((usage) => usage.path),
            ["/t.json"]
        );
    });
});

describe("layoutLabel", () => {
    it("names a layout by its file and layout set, or by its file alone without layout sets", () => {
        assert.equal(layoutLabel("/app/App/ui/form/layouts/Page.json"), "Page.json (form)");
        assert.equal(layoutLabel("/app/App/ui/layouts/Page.json"), "Page.json");
    });
});

describe("entryUsage", () => {
    const text = appFiles[0]!.text;

    it("gives the entry's id, what it says, and each layout that names it once, in order", () => {
        const usage = entryUsage(text, text.indexOf('"app.title"') + 2, texts, [second, first]);
        assert.equal(usage?.info.id, "app.title");
        assert.equal(text.slice(usage!.idNode.offset, usage!.idNode.offset + usage!.idNode.length), '"app.title"');
        assert.deepEqual(usage?.layouts, ["B.json (pdf)", "A.json (form)"]);
    });

    it("gives nothing for an entry whose id the texts do not have, as when the file has not been read again yet", () => {
        const added = JSON.stringify({ language: "nb", resources: [{ id: "just.added", value: "Ny" }] });
        assert.equal(entryUsage(added, added.indexOf('"just.added"') + 2, texts, [first]), undefined);
    });

    it("gives no layouts for an id none names, and nothing away from an entry's id", () => {
        assert.deepEqual(entryUsage(text, text.indexOf('"shared.text"') + 2, texts, [first, second])?.layouts, []);
        assert.equal(entryUsage(text, text.indexOf('"Tittel"') + 2, texts, [first]), undefined);
    });
});
