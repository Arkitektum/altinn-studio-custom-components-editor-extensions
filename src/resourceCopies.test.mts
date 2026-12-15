import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { findCopiedEntries, removalEdits } from "./resourceCopies.ts";
import type { TextEdit } from "./rename.ts";
import { buildAppTexts } from "./appTexts.ts";

function resourceText(language: string, resources: Record<string, string>): string {
    return JSON.stringify({ language, resources: Object.entries(resources).map(([id, value]) => ({ id, value })) }, null, 4);
}

const appNb = resourceText("nb", { "app.own": "Egen", "shared.same": "Lik", "shared.changed": "Endret", "shared.empty": "" });
const texts = buildAppTexts({
    appFiles: [
        { language: "nb", path: "/app/resource.nb.json", text: appNb },
        { language: "nn", path: "/app/resource.nn.json", text: resourceText("nn", { "shared.same": "Lik" }) }
    ],
    packageFiles: [
        {
            language: "nb",
            path: "/package/resource.nb.json",
            text: resourceText("nb", { "shared.same": "Lik", "shared.changed": "Pakke", "shared.empty": "" })
        },
        { language: "nn", path: "/package/resource.nn.json", text: resourceText("nn", { "shared.same": "Lik nn" }) }
    ]
});

const apply = (text: string, edits: TextEdit[]): string =>
    [...edits]
        .sort((a, b) => b.offset - a.offset)
        .reduce((result, edit) => result.slice(0, edit.offset) + edit.newText + result.slice(edit.offset + edit.length), text);
const ids = (text: string): string[] => (JSON.parse(text) as { resources: { id: string }[] }).resources.map((entry) => entry.id);

describe("findCopiedEntries", () => {
    it("finds the entries whose text is the package's in the file's language, an empty one included, with the id string", () => {
        const copies = findCopiedEntries(appNb, "nb", texts);
        assert.deepEqual(
            copies.map((copy) => [copy.id, copy.index]),
            [
                ["shared.same", 1],
                ["shared.empty", 3]
            ]
        );
        assert.equal(appNb.slice(copies[0]!.idNode.offset, copies[0]!.idNode.offset + copies[0]!.idNode.length), '"shared.same"');
    });

    it("compares with the package's text in the file's own language", () => {
        assert.deepEqual(findCopiedEntries(resourceText("nn", { "shared.same": "Lik" }), "nn", texts), []);
    });

    it("takes the entry's own text, so a duplicate entry with another text is not a copy", () => {
        const duplicate = resourceText("nb", { "shared.same": "Lik" }).replace(
            '"value": "Lik"',
            '"value": "Lik"\n        }, {\n            "id": "shared.same", "value": "Annen"'
        );
        assert.deepEqual(
            findCopiedEntries(duplicate, "nb", texts).map((copy) => copy.index),
            [0]
        );
    });

    it("leaves out an entry without a text of its own, even for an id the package does not have", () => {
        const noValue = JSON.stringify({ language: "nb", resources: [{ id: "app.own" }, { id: "shared.same" }] });
        assert.deepEqual(findCopiedEntries(noValue, "nb", texts), []);
    });

    it("finds nothing in a file that is not valid JSON or not a list of entries", () => {
        for (const text of [
            '{ "resources": [ { "id": "shared.same", "value": "Lik" }',
            '{ "resources": "none" }',
            '{ "resources": ["x"] }',
            "[]",
            '{ "resources": [{ "value": "Lik" }] }'
        ]) {
            assert.deepEqual(findCopiedEntries(text, "nb", texts), [], text);
        }
    });
});

describe("removalEdits", () => {
    const text = resourceText("nb", { "a.a": "A", "b.b": "B", "c.c": "C", "d.d": "D" });

    it("removes one entry with its comma, wherever it is, keeping the file's layout", () => {
        assert.deepEqual(ids(apply(text, removalEdits(text, [0]))), ["b.b", "c.c", "d.d"]);
        assert.deepEqual(ids(apply(text, removalEdits(text, [1]))), ["a.a", "c.c", "d.d"]);
        const last = apply(text, removalEdits(text, [3]));
        assert.deepEqual(ids(last), ["a.a", "b.b", "c.c"]);
        assert.equal(last, resourceText("nb", { "a.a": "A", "b.b": "B", "c.c": "C" }));
        assert.equal(apply(text, removalEdits(text, [1])), resourceText("nb", { "a.a": "A", "c.c": "C", "d.d": "D" }));
    });

    it("removes several entries without overlapping edits, a run at the end and every entry included", () => {
        const several = removalEdits(text, [3, 0, 2]);
        const sorted = [...several].sort((a, b) => a.offset - b.offset);
        sorted.slice(1).forEach((edit, index) => assert.ok(edit.offset >= sorted[index]!.offset + sorted[index]!.length, "edits must not overlap"));
        assert.deepEqual(ids(apply(text, several)), ["b.b"]);
        assert.deepEqual(ids(apply(text, removalEdits(text, [1, 2]))), ["a.a", "d.d"]);
        assert.equal(apply(text, removalEdits(text, [0, 1, 2, 3])), JSON.stringify({ language: "nb", resources: [] }, null, 4));
    });

    it("ignores indexes outside the list and changes nothing in a file that is not valid", () => {
        assert.deepEqual(removalEdits(text, [-1, 4]), []);
        assert.deepEqual(removalEdits(text, []), []);
        assert.deepEqual(removalEdits(JSON.stringify({ language: "nb", resources: [] }, null, 4), [0]), []);
        assert.deepEqual(removalEdits("{ broken", [0]), []);
    });
});
