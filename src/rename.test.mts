import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { newIdRefusal, planRename, renameEdits, renameRefusal } from "./rename.ts";
import type { ResourceFile } from "./appTexts.ts";
import { buildAppTexts } from "./appTexts.ts";

function file(origin: string, language: string, resources: Record<string, string>): ResourceFile {
    return {
        language,
        path: `/${origin}/resource.${language}.json`,
        text: JSON.stringify({ language, resources: Object.entries(resources).map(([id, value]) => ({ id, value })) }, null, 4)
    };
}

const appFiles = [file("app", "nb", { "app.own": "Egen", "app.copy": "Pakke", "app.other": "Annen" }), file("app", "nn", { "app.own": "Eigen" })];
const texts = buildAppTexts({
    appFiles,
    packageFiles: [file("package", "nb", { "app.copy": "Pakke", "package.only": "Bare pakken" })]
});
const apply = (text: string, edits: { offset: number; length: number; newText: string }[]): string =>
    [...edits]
        .sort((a, b) => b.offset - a.offset)
        .reduce((result, edit) => result.slice(0, edit.offset) + edit.newText + result.slice(edit.offset + edit.length), text);

describe("renameRefusal", () => {
    it("allows an id only the app has", () => {
        assert.equal(renameRefusal(texts, "app.own"), undefined);
    });

    it("refuses an id the package has, whether the app has a copy or not, and an id neither has", () => {
        assert.match(
            renameRefusal(texts, "app.copy") ?? "",
            /^"app\.copy" is in the components package\. Renaming it here would only rename the app's copy/
        );
        assert.match(renameRefusal(texts, "package.only") ?? "", /is in the components package/);
        assert.equal(renameRefusal(texts, "no.such"), `"no.such" is not in the app's texts, so there is nothing to rename.`);
    });
});

describe("newIdRefusal", () => {
    it("allows a new id in the dotted shape that neither source has", () => {
        assert.equal(newIdRefusal(texts, "app.own", "app.renamed"), undefined);
    });

    it("refuses the same id, one that is not in the dotted shape, and one that is taken", () => {
        assert.equal(newIdRefusal(texts, "app.own", "app.own"), `The new id is the same as "app.own".`);
        for (const newId of ["single", "with space.x", "a..b", 'quote".x', ""]) {
            assert.match(newIdRefusal(texts, "app.own", newId) ?? "", /is not a text id/, newId);
        }
        assert.equal(newIdRefusal(texts, "app.own", "app.other"), `"app.other" is already in the app's texts or in the components package.`);
        assert.match(newIdRefusal(texts, "app.own", "package.only") ?? "", /already in/);
    });
});

describe("renameEdits", () => {
    const layout = JSON.stringify(
        {
            data: {
                layout: [
                    {
                        id: "a",
                        type: "Custom",
                        tagName: "custom-x",
                        resourceBindings: { title: "app.own", group: { title: "app.own" } },
                        textResourceBindings: { description: ["if", true, "app.own", "else", "app.other"] }
                    },
                    { id: "app.own", type: "Header", hidden: ["equals", ["text", "app.own"], "app.own"] }
                ]
            }
        },
        null,
        4
    );

    it("renames every reference in the layouts and the entry in each resource file, nothing else", () => {
        const files = renameEdits("app.own", "app.renamed", [{ path: "/layouts/A.json", text: layout }], appFiles);
        assert.deepEqual(
            files.map((entry) => [entry.path, entry.edits.length]),
            [
                ["/layouts/A.json", 4],
                ["/app/resource.nb.json", 1],
                ["/app/resource.nn.json", 1]
            ]
        );
        const renamed = JSON.parse(apply(layout, files[0]!.edits));
        const [custom, header] = renamed.data.layout;
        assert.deepEqual(custom.resourceBindings, { title: "app.renamed", group: { title: "app.renamed" } });
        assert.deepEqual(custom.textResourceBindings.description, ["if", true, "app.renamed", "else", "app.other"]);
        assert.equal(header.id, "app.own", "a component id is not a text id");
        assert.deepEqual(header.hidden, ["equals", ["text", "app.renamed"], "app.own"]);
        const nb = JSON.parse(apply(appFiles[0]!.text, files[1]!.edits));
        assert.deepEqual(
            nb.resources.map((entry: { id: string }) => entry.id),
            ["app.renamed", "app.copy", "app.other"]
        );
    });

    it("leaves out files without the id, and a string still being typed", () => {
        const typing = '{ "tagName": "custom-x", "resourceBindings": { "title": "app.own\n';
        assert.deepEqual(
            renameEdits("app.own", "app.renamed", [{ path: "/layouts/B.json", text: typing }], [appFiles[0]!]).map((entry) => entry.path),
            ["/app/resource.nb.json"]
        );
        assert.deepEqual(renameEdits("none.here", "x.y", [{ path: "/layouts/A.json", text: layout }], appFiles), []);
    });
});

describe("planRename", () => {
    const read = (path: string) => appFiles.find((candidate) => candidate.path === path)?.text;

    it("renames in the layouts and in the app's resource file for each language", () => {
        const plan = planRename(texts, [], read, "app.own", "app.renamed");
        assert.ok("files" in plan);
        assert.deepEqual(
            plan.files.map((entry) => entry.path),
            ["/app/resource.nb.json", "/app/resource.nn.json"]
        );
        const unread = planRename(texts, [], (path) => (path.endsWith("nn.json") ? undefined : read(path)), "app.own", "app.renamed");
        assert.deepEqual("files" in unread ? unread.files.map((entry) => entry.path) : [], ["/app/resource.nb.json"]);
    });

    it("says why when the id or the new id cannot be used", () => {
        assert.deepEqual(planRename(texts, [], read, "app.copy", "app.renamed"), { refusal: renameRefusal(texts, "app.copy") });
        assert.deepEqual(planRename(texts, [], read, "app.own", "app.other"), { refusal: newIdRefusal(texts, "app.own", "app.other") });
    });
});
