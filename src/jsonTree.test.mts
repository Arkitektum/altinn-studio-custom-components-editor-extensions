import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { JsonObject, JsonString } from "./jsonTree.ts";
import { findLocationAt, parseJsonTree, visitStrings } from "./jsonTree.ts";

/** The offset of the first occurrence of the marker, plus a distance into it. */
function offsetOf(text: string, marker: string, into = 0): number {
    const index = text.indexOf(marker);
    assert.notEqual(index, -1, `marker ${marker} not in the text`);
    return index + into;
}

describe("parseJsonTree", () => {
    it("reads objects, arrays, strings and literals with their positions", () => {
        const text = '{ "a": [1, true, null, "x"], "b": { "c": "d" } }';
        const root = parseJsonTree(text) as JsonObject;
        assert.equal(root.type, "object");
        assert.equal(root.offset, 0);
        assert.equal(root.length, text.length);
        assert.deepEqual(
            root.properties.map((property) => property.key.value),
            ["a", "b"]
        );
        const array = root.properties[0]?.value;
        assert.equal(array?.type, "array");
        assert.deepEqual(array?.type === "array" ? array.items.map((item) => item.type) : [], ["number", "boolean", "null", "string"]);
        const d = (root.properties[1]?.value as JsonObject).properties[0]?.value as JsonString;
        assert.equal(d.value, "d");
        assert.equal(d.offset, text.indexOf('"d"'));
        assert.equal(d.length, 3);
        assert.equal(d.closed, true);
    });

    it("resolves escapes in string values", () => {
        const root = parseJsonTree('{ "a": "line\\nbreak \\"quoted\\" \\u00e6\\\\" }') as JsonObject;
        assert.equal((root.properties[0]?.value as JsonString).value, 'line\nbreak "quoted" æ\\');
    });

    it("keeps what comes before an error and ends the open containers there", () => {
        const text = '{ "a": { "title": "resource.x" }, "b": , "c": "never" }';
        const root = parseJsonTree(text) as JsonObject;
        assert.deepEqual(
            root.properties.map((property) => property.key.value),
            ["a", "b"]
        );
        assert.equal(((root.properties[0]?.value as JsonObject).properties[0]?.value as JsonString).value, "resource.x");
    });

    it("ends a string left open at the end of its line", () => {
        const text = '{ "a": "resource.\n}';
        const root = parseJsonTree(text) as JsonObject;
        const value = root.properties[0]?.value as JsonString;
        assert.equal(value.value, "resource.");
        assert.equal(value.closed, false);
        assert.equal(value.offset + value.length, text.indexOf("\n"));
    });

    it("skips comments", () => {
        const root = parseJsonTree('// heading\n{ /* note */ "a": "b" }') as JsonObject;
        assert.equal((root.properties[0]?.value as JsonString).value, "b");
    });

    it("answers undefined for an empty document", () => {
        assert.equal(parseJsonTree("   "), undefined);
    });
});

describe("findLocationAt", () => {
    const text = '{ "data": { "layout": [ { "id": "x", "resourceBindings": { "title": "resource.a" } } ] } }';
    const root = parseJsonTree(text);

    it("finds a string value with its path and ancestors", () => {
        const location = findLocationAt(root, offsetOf(text, '"resource.a"', 3));
        assert.equal(location?.node.type, "string");
        assert.equal((location?.node as JsonString).value, "resource.a");
        assert.deepEqual(location?.path, ["data", "layout", 0, "resourceBindings", "title"]);
        assert.deepEqual(
            location?.ancestors.map((ancestor) => ancestor.type),
            ["object", "object", "array", "object", "object"]
        );
        assert.equal(location?.isKey, false);
    });

    it("counts a string from just after its opening quote to its closing quote", () => {
        const start = offsetOf(text, '"resource.a"');
        assert.equal(findLocationAt(root, start), undefined);
        assert.equal((findLocationAt(root, start + 1)?.node as JsonString).value, "resource.a");
        assert.equal((findLocationAt(root, start + '"resource.a'.length)?.node as JsonString).value, "resource.a");
        assert.equal(findLocationAt(root, start + '"resource.a"'.length), undefined);
    });

    it("marks a property name as a key", () => {
        const location = findLocationAt(root, offsetOf(text, '"title"', 2));
        assert.equal(location?.isKey, true);
        assert.deepEqual(location?.path, ["data", "layout", 0, "resourceBindings", "title"]);
    });

    it("answers undefined between values", () => {
        assert.equal(findLocationAt(root, offsetOf(text, ", ", 1)), undefined);
        assert.equal(findLocationAt(undefined, 0), undefined);
    });

    it("finds the string being typed in a document left open there", () => {
        const typing = '{ "resourceBindings": { "title": "resource.\n';
        const location = findLocationAt(parseJsonTree(typing), typing.length - 1);
        assert.equal((location?.node as JsonString).value, "resource.");
        assert.deepEqual(location?.path, ["resourceBindings", "title"]);
    });
});

describe("visitStrings", () => {
    it("visits every string value in document order, and no property names", () => {
        const visited: string[] = [];
        visitStrings(parseJsonTree('{ "a": "1", "b": ["2", { "c": "3" }], "d": 4 }'), (location) => {
            visited.push(`${location.path.join("/")}=${(location.node as JsonString).value}`);
        });
        assert.deepEqual(visited, ["a=1", "b/0=2", "b/1/c=3"]);
    });
});
