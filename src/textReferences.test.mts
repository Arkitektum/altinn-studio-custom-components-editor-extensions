import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { TEXT_ID_PATTERN, findMissingReferences, findReferenceAt, findReferences, findStringAt } from "./textReferences.ts";
import { parseJsonTree } from "./jsonTree.ts";

const layout = JSON.stringify(
    {
        data: {
            layout: [
                {
                    id: "custom",
                    type: "Custom",
                    tagName: "custom-table-part",
                    resourceBindings: { title: "resource.title", part: { title: "resource.part.title", emptyFieldText: "resource.empty" } },
                    dataModelBindings: { data: "some.path" }
                },
                {
                    id: "paragraph",
                    type: "Paragraph",
                    textResourceBindings: {
                        title: "resource.paragraph",
                        description: ["if", ["equals", ["dataModel", "a.b"], "x.y"], "resource.then", "else", ["if", true, "resource.nested"]],
                        help: ["concat", ["text", "resource.inside"], "literal.text"]
                    }
                },
                { id: "plain", type: "Header", hidden: ["equals", ["text", "resource.anywhere", "extra.argument"], "x"], name: "not.a.reference" },
                { id: "odd", type: "Custom", tagName: "custom-x", resourceBindings: { list: ["in.an.array"] } }
            ]
        }
    },
    null,
    4
);

describe("findReferences", () => {
    const references = findReferences(parseJsonTree(layout)).map((reference) => `${reference.kind}:${reference.node.value}`);

    it("finds resourceBindings ids at any depth, including groups", () => {
        assert.deepEqual(
            references.filter((reference) => reference.startsWith("resourceBindings:")),
            ["resourceBindings:resource.title", "resourceBindings:resource.part.title", "resourceBindings:resource.empty"]
        );
    });

    it("finds textResourceBindings values and the results of if expressions, not their conditions", () => {
        assert.deepEqual(
            references.filter((reference) => reference.startsWith("textResourceBindings:")),
            ["textResourceBindings:resource.paragraph", "textResourceBindings:resource.then", "textResourceBindings:resource.nested"]
        );
    });

    it("finds the id of a text expression wherever it is", () => {
        assert.deepEqual(
            references.filter((reference) => reference.startsWith("textExpression:")),
            ["textExpression:resource.inside", "textExpression:resource.anywhere"]
        );
    });

    it("leaves out data model paths, literals, the else keyword, ordinary properties, extra text arguments and arrays in resourceBindings", () => {
        for (const value of [
            "some.path",
            "a.b",
            "x.y",
            "else",
            "literal.text",
            "not.a.reference",
            "custom",
            "Custom",
            "extra.argument",
            "in.an.array"
        ]) {
            assert.ok(!references.some((reference) => reference.endsWith(`:${value}`)), `${value} was taken as a reference`);
        }
    });
});

describe("findReferenceAt", () => {
    const root = parseJsonTree(layout);

    it("answers the reference the offset is inside", () => {
        const reference = findReferenceAt(root, layout.indexOf('"resource.part.title"') + 4);
        assert.equal(reference?.kind, "resourceBindings");
        assert.equal(reference?.node.value, "resource.part.title");
    });

    it("answers nothing on a binding name or a string that is not a reference", () => {
        assert.equal(findReferenceAt(root, layout.indexOf('"emptyFieldText"') + 2), undefined);
        assert.equal(findReferenceAt(root, layout.indexOf('"some.path"') + 2), undefined);
    });
});

describe("findStringAt", () => {
    it("answers any string value, reference or not, and no property names", () => {
        const root = parseJsonTree(layout);
        assert.equal(findStringAt(root, layout.indexOf('"not.a.reference"') + 2)?.value, "not.a.reference");
        assert.equal(findStringAt(root, layout.indexOf('"tagName"') + 2), undefined);
    });
});

describe("findMissingReferences", () => {
    it("finds unknown ids in resourceBindings only, and only strings shaped like ids", () => {
        const tree = parseJsonTree(
            JSON.stringify({
                resourceBindings: { a: "known.id", b: "missing.id", c: "plain text" },
                textResourceBindings: { title: "missing.too" }
            })
        );
        assert.deepEqual(
            findMissingReferences(tree, (id) => id === "known.id").map((reference) => reference.node.value),
            ["missing.id"]
        );
    });
});

describe("TEXT_ID_PATTERN", () => {
    it("takes dotted words as ids and anything else as literal text", () => {
        for (const id of ["resource.title", "general.edit", "altinn.formPdfFileName", "a-b.c_d.e"]) {
            assert.ok(TEXT_ID_PATTERN.test(id), id);
        }
        for (const text of ["Signer", "resource.", "Ikke oppgitt.", "https://example.com/a.b", "two words.x"]) {
            assert.ok(!TEXT_ID_PATTERN.test(text), text);
        }
    });
});
