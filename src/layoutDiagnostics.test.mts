import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { copiedMessage, missingMessage, unknownPathMessage, untranslatedMessage } from "./presentation.ts";
import type { ResourceFile } from "./appTexts.ts";
import { buildAppTexts } from "./appTexts.ts";
import { layoutDiagnostics } from "./layoutDiagnostics.ts";
import { parseJsonTree } from "./jsonTree.ts";

function file(origin: string, language: string, resources: Record<string, string>): ResourceFile {
    return {
        language,
        path: `/${origin}/resource.${language}.json`,
        text: JSON.stringify({ language, resources: Object.entries(resources).map(([id, value]) => ({ id, value })) })
    };
}

const texts = buildAppTexts({
    appFiles: [
        file("app", "nb", { "app.everywhere": "Alle", "app.nb.only": "Bare nb", "app.empty.nn": "Tom nn" }),
        file("app", "nn", { "app.everywhere": "Alle", "app.empty.nn": "" }),
        file("app", "en", { "app.everywhere": "All", "app.empty.nn": "Empty nn" })
    ],
    packageFiles: [
        file("package", "nb", { "package.nb": "Pakke" }),
        file("package", "nn", { "package.nb": "Pakke" }),
        file("package", "en", { "package.nb": "Package" })
    ]
});

const layout = JSON.stringify(
    {
        data: {
            layout: [
                {
                    id: "a",
                    type: "Custom",
                    tagName: "custom-x",
                    resourceBindings: {
                        title: "app.nb.only",
                        unknown: "nowhere.at.all",
                        fine: "app.everywhere",
                        empty: "app.empty.nn",
                        pkg: "package.nb"
                    },
                    textResourceBindings: { title: "app.nb.only", other: "also.nowhere" }
                },
                { id: "b", type: "Header", hidden: ["equals", ["text", "app.nb.only"], "x"] }
            ]
        }
    },
    null,
    4
);

describe("layoutDiagnostics", () => {
    const found = layoutDiagnostics(parseJsonTree(layout), texts);

    it("warns on unknown ids in resourceBindings, and hints at known ids missing a language wherever they are, in document order", () => {
        assert.deepEqual(
            found.map((problem) => [problem.severity, problem.node.value]),
            [
                ["hint", "app.nb.only"],
                ["warning", "nowhere.at.all"],
                ["hint", "app.nb.only"],
                ["hint", "app.nb.only"]
            ]
        );
    });

    it("says which languages are missing, and what is unknown", () => {
        assert.equal(found[0]?.message, untranslatedMessage("app.nb.only", ["nn", "en"]));
        assert.equal(found[1]?.message, missingMessage("nowhere.at.all"));
        assert.equal(layout.slice(found[1]!.node.offset, found[1]!.node.offset + found[1]!.node.length), '"nowhere.at.all"');
    });

    it("counts an empty text and a package text as a text, and only asks for the app's languages", () => {
        const values = found.map((problem) => problem.node.value);
        assert.ok(!values.includes("app.empty.nn"));
        assert.ok(!values.includes("package.nb"));
        const nbOnly = buildAppTexts({ appFiles: [file("app", "nb", { "app.nb.only": "Bare nb" })], packageFiles: [] });
        assert.deepEqual(
            layoutDiagnostics(parseJsonTree(layout), nbOnly).filter((problem) => problem.severity === "hint"),
            []
        );
    });

    it("finds nothing in an empty document", () => {
        assert.deepEqual(layoutDiagnostics(undefined, texts), []);
    });
});

describe("layoutDiagnostics on dataModelBindings", () => {
    const bound = JSON.stringify({
        data: {
            layout: [
                {
                    id: "a",
                    type: "Custom",
                    tagName: "custom-x",
                    dataModelBindings: {
                        simpleBinding: "skjema.ukjent",
                        known: "skjema.navn",
                        other: { dataType: "Other", field: "annet.ukjent" },
                        lost: { dataType: "Missing", field: "hva.som.helst" }
                    }
                }
            ]
        }
    });
    const models = (dataType: string | undefined) =>
        dataType === undefined
            ? {
                  dataType: "Main",
                  paths: [
                      { path: "skjema", type: "object" },
                      { path: "skjema.navn", type: "string" }
                  ]
              }
            : dataType === "Other"
              ? { dataType: "Other", paths: [{ path: "annet", type: "string" }] }
              : undefined;

    it("warns on each path its model does not have, naming the model, and skips a model that is not found", () => {
        const found = layoutDiagnostics(parseJsonTree(bound), texts, models);
        assert.deepEqual(
            found.map((problem) => [problem.severity, problem.node.value, problem.message]),
            [
                ["warning", "skjema.ukjent", unknownPathMessage("skjema.ukjent", "Main")],
                ["warning", "annet.ukjent", unknownPathMessage("annet.ukjent", "Other")]
            ]
        );
    });

    it("checks no bindings without models, and none still being typed", () => {
        assert.deepEqual(layoutDiagnostics(parseJsonTree(bound), texts), []);
        const open = '{"data":{"layout":[{"id":"a","dataModelBindings":{"simpleBinding":"skjema.ukj';
        assert.deepEqual(layoutDiagnostics(parseJsonTree(open), texts, models), []);
    });
});

describe("layoutDiagnostics on app copies of package texts", () => {
    const copies = buildAppTexts({
        appFiles: [
            file("app", "nb", { "shared.same": "Lik", "shared.mixed": "Lik", "shared.empty": "", "app.own": "Egen" }),
            file("app", "nn", { "shared.same": "Lik nn", "shared.mixed": "Annleis" })
        ],
        packageFiles: [
            file("package", "nb", { "shared.same": "Lik", "shared.mixed": "Lik", "shared.empty": "" }),
            file("package", "nn", { "shared.same": "Lik nn", "shared.mixed": "Lik nn", "shared.empty": "Tom" })
        ]
    });
    const document = JSON.stringify({
        tagName: "custom-x",
        resourceBindings: { a: "shared.same", b: "shared.mixed", c: "shared.empty", d: "app.own" }
    });
    const found = layoutDiagnostics(parseJsonTree(document), copies).filter((problem) => problem.message.startsWith("The app's"));

    it("hints once per id use, naming each language whose app text is the package's word for word, an empty one included", () => {
        assert.deepEqual(
            found.map((problem) => [problem.severity, problem.node.value, problem.message]),
            [
                ["hint", "shared.same", copiedMessage("shared.same", ["nb", "nn"])],
                ["hint", "shared.mixed", copiedMessage("shared.mixed", ["nb"])],
                ["hint", "shared.empty", copiedMessage("shared.empty", ["nb"])]
            ]
        );
    });
});
