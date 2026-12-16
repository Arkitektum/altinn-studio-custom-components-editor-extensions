import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { layoutUsages, referenceIdInLayout, referenceIdInResourceFile, referenceLocations } from "./textUsages.ts";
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
