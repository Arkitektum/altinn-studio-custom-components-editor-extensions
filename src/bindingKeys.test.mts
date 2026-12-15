import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { BindingDefaults, BindingKey } from "./bindingKeys.ts";
import { bindingKeyInfo, findBindingKeyAt, parseBindingDefaults } from "./bindingKeys.ts";
import { parseJsonTree } from "./jsonTree.ts";

const layout = JSON.stringify(
    {
        data: {
            layout: [
                {
                    id: "address",
                    type: "Custom",
                    tagName: "custom-address",
                    resourceBindings: { title: "resource.title", adresse: { emptyFieldText: "resource.empty" } },
                    textResourceBindings: { label: "resource.label" }
                },
                { id: "untagged", type: "Custom", resourceBindings: { orphan: "resource.orphan" } },
                { id: "listed", type: "Custom", tagName: "custom-list", resourceBindings: { list: [{ inArray: "resource.in.array" }] } }
            ]
        }
    },
    null,
    4
);

/** The key at the offset just inside the given quoted text. */
function keyAt(text: string, quoted: string, into = 1): BindingKey | undefined {
    const offset = text.indexOf(quoted);
    assert.notEqual(offset, -1, `${quoted} is not in the text`);
    return findBindingKeyAt(parseJsonTree(text), offset + into);
}

describe("findBindingKeyAt", () => {
    it("finds a key directly in resourceBindings, with its component's tag name and its value", () => {
        const key = keyAt(layout, '"title"');
        assert.equal(key?.tagName, "custom-address");
        assert.equal(key?.path, "title");
        assert.equal(key?.node.value, "title");
        assert.deepEqual(key?.value?.type === "string" ? key.value.value : undefined, "resource.title");
    });

    it("finds a group and a key inside it, named by their dotted path", () => {
        assert.equal(keyAt(layout, '"adresse"')?.path, "adresse");
        assert.equal(keyAt(layout, '"adresse"')?.value?.type, "object");
        assert.equal(keyAt(layout, '"emptyFieldText"')?.path, "adresse.emptyFieldText");
    });

    it("finds a key still being typed, which has no value yet", () => {
        const text = '{ "type": "Custom", "tagName": "custom-address", "resourceBindings": {\n    "tit\n';
        const key = keyAt(text, '"tit');
        assert.equal(key?.path, "tit");
        assert.equal(key?.value, undefined);
    });

    it("ignores values, the resourceBindings key itself, other objects, components without a tag name and keys under arrays", () => {
        assert.equal(keyAt(layout, '"resource.title"'), undefined);
        assert.equal(keyAt(layout, '"resourceBindings"'), undefined);
        assert.equal(keyAt(layout, '"label"'), undefined);
        assert.equal(keyAt(layout, '"tagName"'), undefined);
        assert.equal(keyAt(layout, '"orphan"'), undefined);
        assert.equal(keyAt(layout, '"inArray"'), undefined);
        assert.equal(findBindingKeyAt(undefined, 0), undefined);
    });
});

describe("bindingKeyInfo", () => {
    const defaults: BindingDefaults = {
        "custom-address": { title: "resource.default.title", "adresse.title": "resource.adresse.title", "adresse.emptyFieldText": null }
    };
    const key = (tagName: string, path: string): BindingKey => ({
        tagName,
        path,
        node: { type: "string", offset: 0, length: 0, value: path, closed: true }
    });

    it("gives a key's default id, or null when it has none", () => {
        assert.deepEqual(bindingKeyInfo(defaults, key("custom-address", "title")), { kind: "key", defaultId: "resource.default.title" });
        assert.deepEqual(bindingKeyInfo(defaults, key("custom-address", "adresse.emptyFieldText")), { kind: "key", defaultId: null });
    });

    it("lists the keys of a group with their defaults, by their names inside it", () => {
        assert.deepEqual(bindingKeyInfo(defaults, key("custom-address", "adresse")), {
            kind: "group",
            keys: [
                { key: "title", defaultId: "resource.adresse.title" },
                { key: "emptyFieldText", defaultId: null }
            ]
        });
    });

    it("tells a key the component does not read, which a name that only starts the same is", () => {
        assert.deepEqual(bindingKeyInfo(defaults, key("custom-address", "other")), { kind: "unread" });
        assert.deepEqual(bindingKeyInfo(defaults, key("custom-address", "adr")), { kind: "unread" });
    });

    it("knows nothing of a component the defaults do not have, or without defaults", () => {
        assert.equal(bindingKeyInfo(defaults, key("custom-elsewhere", "title")), undefined);
        assert.equal(bindingKeyInfo(undefined, key("custom-address", "title")), undefined);
    });
});

describe("parseBindingDefaults", () => {
    it("reads an object of objects", () => {
        assert.deepEqual(parseBindingDefaults('{ "custom-a": { "title": "a.b", "empty": null }, "custom-b": {} }'), {
            "custom-a": { title: "a.b", empty: null },
            "custom-b": {}
        });
    });

    it("answers undefined for anything else", () => {
        for (const text of ["{ not json", "[]", "null", '{ "custom-a": "title" }', '{ "custom-a": [] }', '{ "custom-a": null }']) {
            assert.equal(parseBindingDefaults(text), undefined, text);
        }
    });
});
