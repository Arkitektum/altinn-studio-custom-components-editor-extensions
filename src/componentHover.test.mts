import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { componentHover, documentationUrl, findTagNameAt, parseDataModelBindingKeys } from "./componentHover.ts";
import { parseJsonTree } from "./jsonTree.ts";

describe("parseDataModelBindingKeys", () => {
    it("reads each component's keys, and leaves out an entry of another shape", () => {
        const keys = parseDataModelBindingKeys(
            JSON.stringify({
                "custom-a": { expected: ["data"], oneOf: [["simpleBinding", "data"]], optional: ["extra"], deprecated: { old: "Use data", bad: 1 } },
                "custom-b": { expected: [], deprecated: {}, oneOf: [[1]], optional: "x" },
                "custom-c": { expected: "data", deprecated: {} },
                "custom-d": { expected: [] },
                "custom-e": null
            })
        );
        assert.deepEqual(keys, {
            "custom-a": { expected: ["data"], oneOf: [["simpleBinding", "data"]], optional: ["extra"], deprecated: { old: "Use data" } },
            "custom-b": { expected: [], deprecated: {} }
        });
    });

    it("refuses a file that is not a JSON object", () => {
        for (const text of ["{", "[]", "null", "3"]) {
            assert.equal(parseDataModelBindingKeys(text), undefined, text);
        }
    });
});

describe("findTagNameAt", () => {
    const text = JSON.stringify(
        {
            data: {
                layout: [{ id: "a", type: "Custom", tagName: "custom-field-adresse", options: [{ tagName: "custom-nested" }] }],
                tagName: "custom-not-a-component"
            }
        },
        null,
        4
    );
    const root = parseJsonTree(text);
    const at = (quoted: string, into = 1) => findTagNameAt(root, text.indexOf(quoted) + into)?.value;

    it("finds a component's tagName value in the layout", () => {
        assert.equal(at('"custom-field-adresse"'), "custom-field-adresse");
        assert.equal(at('"custom-field-adresse"', '"custom-field-adresse"'.length - 1), "custom-field-adresse");
    });

    it("finds nothing where only one step of data.layout[<n>].tagName differs", () => {
        for (const document of [
            { other: { layout: [{ tagName: "custom-x" }] } },
            { data: { other: [{ tagName: "custom-x" }] } },
            { data: { layout: { first: { tagName: "custom-x" } } } },
            { data: { layout: [{ tagName: ["custom-x"] }] } }
        ]) {
            const source = JSON.stringify(document);
            assert.equal(findTagNameAt(parseJsonTree(source), source.indexOf('"custom-x"') + 1), undefined, source);
        }
    });

    it("finds nothing on the key, elsewhere in the component or outside the layout list", () => {
        assert.equal(at('"tagName": "custom-field'), undefined);
        assert.equal(at('"Custom"'), undefined);
        assert.equal(at('"custom-nested"'), undefined);
        assert.equal(at('"custom-not-a-component"'), undefined);
    });
});

describe("componentHover", () => {
    const keys = {
        "custom-a": { expected: ["data", "more"], oneOf: [["simpleBinding", "data"]], optional: ["extra", "other"], deprecated: { old: "Use data" } },
        "custom-text": { expected: [], deprecated: {} }
    };
    const defaults = { "custom-a": { title: "resource.a.title", emptyFieldText: null }, "custom-only-defaults": {} };

    it("lists the bindings by kind, the text keys with their defaults, and the documentation link", () => {
        assert.deepEqual(componentHover("custom-a", keys, defaults), {
            tagName: "custom-a",
            bindings: [
                "Required: data, more",
                "Exactly one of: simpleBinding or data (when more are bound, the first of them in this order is read)",
                "Optional: extra, other",
                "No longer read: old. Use data."
            ],
            resourceKeys: [
                { key: "title", defaultId: "resource.a.title" },
                { key: "emptyFieldText", defaultId: null }
            ],
            documentationUrl: "https://arkitektum.github.io/altinn-studio-custom-components-docs/#component-custom-a"
        });
    });

    it("says a component reads no binding, and leaves out what a file does not have", () => {
        assert.deepEqual(componentHover("custom-text", keys, defaults)?.bindings, ["Reads no data model binding."]);
        const emptyOptional = { "custom-e": { expected: ["data"], optional: [], deprecated: {} } };
        assert.deepEqual(componentHover("custom-e", emptyOptional, undefined)?.bindings, ["Required: data"]);
        assert.equal(componentHover("custom-text", keys, defaults)?.resourceKeys, undefined);
        assert.deepEqual(componentHover("custom-only-defaults", keys, defaults), {
            tagName: "custom-only-defaults",
            resourceKeys: [],
            documentationUrl: documentationUrl("custom-only-defaults")
        });
        assert.equal(componentHover("custom-unknown", keys, defaults), undefined);
        assert.equal(componentHover("custom-a", undefined, undefined), undefined);
    });

    it("escapes the tag name in the link", () => {
        assert.equal(documentationUrl("a b#c"), "https://arkitektum.github.io/altinn-studio-custom-components-docs/#component-a%20b%23c");
    });
});
