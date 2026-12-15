import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { buildAppTexts, definitionTargets, findIdOffset, previewValue, sortLanguages } from "./appTexts.ts";
import type { ResourceFile } from "./appTexts.ts";

function file(origin: string, language: string, resources: Record<string, string>): ResourceFile {
    return {
        language,
        path: `/${origin}/resource.${language}.json`,
        text: JSON.stringify({ language, resources: Object.entries(resources).map(([id, value]) => ({ id, value })) }, null, 4)
    };
}

describe("buildAppTexts", () => {
    const texts = buildAppTexts({
        appFiles: [
            file("app", "nn", { "resource.local": "Lokal", "resource.shared": "Appens" }),
            file("app", "nb", { "resource.local": "Lokal nb" })
        ],
        packageFiles: [
            file("package", "nb", { "resource.shared": "Pakkens", "resource.same": "Lik" }),
            file("package", "nn", { "resource.shared": "Pakka", "resource.same": "Lik" }),
            file("package", "en", { "resource.shared": "Package", "resource.englishOnly": "English" })
        ],
        packageVersion: "17.15.0"
    });

    it("supports the languages the app has files for, nb first", () => {
        assert.deepEqual(texts.languages, ["nb", "nn"]);
    });

    it("lists every id either source has in a supported language, sorted", () => {
        assert.deepEqual(texts.ids, ["resource.local", "resource.same", "resource.shared"]);
    });

    it("lets the app's value win, and keeps the package's value beside it", () => {
        assert.deepEqual(texts.get("resource.shared")?.values, [
            { language: "nb", value: "Pakkens", source: "package" },
            { language: "nn", value: "Appens", source: "app", packageValue: "Pakka" }
        ]);
    });

    it("answers app-only and package-only ids", () => {
        assert.deepEqual(
            texts.get("resource.local")?.values.map((value) => `${value.language}:${value.source}`),
            ["nb:app", "nn:app"]
        );
        assert.deepEqual(
            texts.get("resource.same")?.values.map((value) => `${value.language}:${value.source}`),
            ["nb:package", "nn:package"]
        );
    });

    it("leaves out ids found only in a language the app does not support", () => {
        assert.equal(texts.get("resource.englishOnly"), undefined);
        assert.equal(texts.get("resource.missing"), undefined);
    });

    it("knows which file holds each language", () => {
        assert.equal(texts.fileFor("app", "nn"), "/app/resource.nn.json");
        assert.equal(texts.fileFor("package", "en"), "/package/resource.en.json");
        assert.equal(texts.fileFor("app", "en"), undefined);
        assert.equal(texts.packageVersion, "17.15.0");
    });

    it("falls back to the package's languages for an app without resource files", () => {
        const packageOnly = buildAppTexts({
            appFiles: [],
            packageFiles: [file("package", "en", { "a.b": "x" }), file("package", "nb", { "a.b": "y" })]
        });
        assert.deepEqual(packageOnly.languages, ["nb", "en"]);
        assert.deepEqual(packageOnly.ids, ["a.b"]);
    });

    it("reports files it cannot read and keeps the others", () => {
        const broken = buildAppTexts({
            appFiles: [
                { language: "nb", path: "/app/resource.nb.json", text: "{ not json" },
                { language: "nn", path: "/app/resource.nn.json", text: "{}" }
            ],
            packageFiles: [file("package", "nb", { "a.b": "x" })]
        });
        assert.deepEqual(
            broken.problems.map((problem) => problem.path),
            ["/app/resource.nb.json", "/app/resource.nn.json"]
        );
        assert.deepEqual(broken.get("a.b")?.values, [{ language: "nb", value: "x", source: "package" }]);
    });

    it("skips entries without a string id and value", () => {
        const odd = buildAppTexts({
            appFiles: [
                { language: "nb", path: "/x", text: JSON.stringify({ resources: [{ id: "a.b" }, { value: "v" }, null, { id: "c.d", value: "" }] }) }
            ],
            packageFiles: []
        });
        assert.deepEqual(odd.ids, ["c.d"]);
        assert.deepEqual(odd.get("c.d")?.values, [{ language: "nb", value: "", source: "app" }]);
    });
});

describe("previewValue", () => {
    const info = {
        id: "a.b",
        values: [
            { language: "nn", value: "Nynorsk", source: "app" as const },
            { language: "en", value: "English", source: "app" as const }
        ]
    };

    it("answers the preferred language when the id has it", () => {
        assert.equal(previewValue(info, "en")?.value, "English");
    });

    it("falls back to the first language", () => {
        assert.equal(previewValue(info, "nb")?.value, "Nynorsk");
        assert.equal(previewValue({ id: "x.y", values: [] }, "nb"), undefined);
    });
});

describe("sortLanguages", () => {
    it("puts nb, nn and en first, then the rest alphabetically, without duplicates", () => {
        assert.deepEqual(sortLanguages(["se", "en", "de", "nb", "nn", "en"]), ["nb", "nn", "en", "de", "se"]);
    });
});

describe("findIdOffset", () => {
    it("answers the start of the id's value in its entry", () => {
        const text = file("app", "nb", { "resource.a": "A", "resource.ab": "AB" }).text;
        const offset = findIdOffset(text, "resource.ab");
        assert.equal(text.slice(offset, (offset ?? 0) + '"resource.ab"'.length), '"resource.ab"');
    });

    it("does not take an id for a longer one, or a value for an id", () => {
        const text = JSON.stringify({ resources: [{ id: "x.ab", value: "a.b" }] });
        assert.equal(findIdOffset(text, "a.b"), undefined);
        assert.equal(findIdOffset(text, "x.a"), undefined);
    });
});

describe("definitionTargets", () => {
    const files = [file("app", "nb", { "resource.shared": "Appens" }), file("package", "nn", { "resource.shared": "Pakka" })];
    const texts = buildAppTexts({
        appFiles: [files[0]!, { language: "nn", path: "/app/resource.nn.json", text: JSON.stringify({ language: "nn", resources: [] }) }],
        packageFiles: [files[1]!]
    });
    const read = (path: string): string | undefined => files.find((candidate) => candidate.path === path)?.text;

    it("leads to each language's file, the preview language first, at the quoted id", () => {
        const targets = definitionTargets(texts, texts.get("resource.shared")!, "nn", read);
        assert.deepEqual(
            targets.map((target) => target.path),
            ["/package/resource.nn.json", "/app/resource.nb.json"]
        );
        for (const target of targets) {
            assert.equal(target.text.slice(target.offset, target.offset + target.length), '"resource.shared"');
        }
        assert.deepEqual(
            definitionTargets(texts, texts.get("resource.shared")!, "nb", read).map((target) => target.path),
            ["/app/resource.nb.json", "/package/resource.nn.json"]
        );
    });

    it("leaves out a file that cannot be read or no longer holds the id", () => {
        const info = texts.get("resource.shared")!;
        assert.deepEqual(
            definitionTargets(texts, info, "nb", (path) => (path.startsWith("/app/") ? undefined : read(path))).map((target) => target.path),
            ["/package/resource.nn.json"]
        );
        assert.deepEqual(
            definitionTargets(texts, info, "nb", () => "{}"),
            []
        );
    });
});
