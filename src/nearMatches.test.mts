import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { MAX_NEAR_MATCHES, boundedDistance, findNearMatches, normalize } from "./nearMatches.ts";
import { buildAppTexts } from "./appTexts.ts";

function resourceFile(language: string, entries: [string, string][]): string {
    return JSON.stringify({ language, resources: entries.map(([id, value]) => ({ id, value })) }, null, 4);
}

function setup(app: [string, string][], pkg: [string, string][]) {
    const text = resourceFile("nb", app);
    const texts = buildAppTexts({
        appFiles: [{ language: "nb", path: "/app/resource.nb.json", text }],
        packageFiles: [{ language: "nb", path: "/pkg/resource.nb.json", text: resourceFile("nb", pkg) }]
    });
    return { text, texts };
}

function found(app: [string, string][], pkg: [string, string][], fixed?: (id: string) => boolean) {
    const { text, texts } = setup(app, pkg);
    return findNearMatches(text, "nb", texts, new Map(), fixed).map((match) => [match.idNode.value, match.matches.map((m) => m.packageId)]);
}

describe("normalize", () => {
    it("ignores case, runs of whitespace and closing punctuation", () => {
        assert.equal(normalize("  Søknad   om\tTILTAK. "), "søknad om tiltak");
        assert.equal(normalize("Hvor?!"), "hvor");
        assert.equal(normalize("Merk: viktig"), "merk: viktig");
        assert.equal(normalize(" . "), "");
    });
});

describe("boundedDistance", () => {
    it("counts inserted, removed and changed characters, up to the limit", () => {
        assert.equal(boundedDistance("kitten", "sitting", 3), 3);
        assert.equal(boundedDistance("kitten", "sitting", 2), undefined);
        assert.equal(boundedDistance("abc", "abc", 0), 0);
        assert.equal(boundedDistance("abc", "abd", 0), undefined);
        assert.equal(boundedDistance("abcdef", "abdef", 1), 1);
        assert.equal(boundedDistance("abcdef", "abcdefgh", 1), undefined);
        assert.equal(boundedDistance("", "ab", 2), 2);
        assert.equal(boundedDistance("abcdefghij", "bcdefghijk", 2), 2);
        assert.equal(boundedDistance("abcdefghij", "jihgfedcba", 3), undefined);
    });
});

describe("findNearMatches", () => {
    it("matches a text that differs only in case, whitespace or closing punctuation, at any length", () => {
        assert.deepEqual(found([["app.yes", "ja."]], [["pkg.yes", "Ja"]]), [["app.yes", ["pkg.yes"]]]);
    });

    it("allows one typed character in ten for texts of ten characters or more, and none below", () => {
        assert.deepEqual(found([["app.a", "Adresse til eiendom"]], [["pkg.a", "Adressen til eiendom"]]), [["app.a", ["pkg.a"]]]);
        assert.deepEqual(found([["app.a", "Adresse til eiendom"]], [["pkg.a", "Adressene til eiendom"]]), []);
        assert.deepEqual(found([["app.a", "Adresse"]], [["pkg.a", "Adressen"]]), []);
        assert.deepEqual(found([["app.a", "Ja"]], [["pkg.a", "Nei"]]), []);
    });

    it("puts a closer package id before one earlier by id, and names no more than the limit", () => {
        const { text, texts } = setup(
            [["app.title", "Søknad om tiltak"]],
            [
                ["pkg.a", "Søknad om tiltakk"],
                ["pkg.b", "Søknad om tiltak!"],
                ["pkg.c", "Søknad om tiltak"],
                ["pkg.d", "søknad om tiltak"],
                ["pkg.e", "SØKNAD OM TILTAK"]
            ]
        );
        assert.deepEqual(
            findNearMatches(text, "nb", texts, new Map())[0]?.matches.map((match) => match.packageId),
            ["pkg.b", "pkg.c", "pkg.d"]
        );
    });

    it("names the closest package ids first, then by id, up to the limit, with each one's text", () => {
        const { text, texts } = setup(
            [["app.title", "Søknad om tiltak"]],
            [
                ["pkg.z", "Søknad om tiltak."],
                ["pkg.y", "Søknad om tiltaket"],
                ["pkg.b", "Søknad om tiltak"],
                ["pkg.a", "Søknad om tiltak"],
                ["pkg.far", "Søknad om tillatelse"]
            ]
        );
        const [match] = findNearMatches(text, "nb", texts, new Map());
        assert.equal(MAX_NEAR_MATCHES, 3);
        assert.deepEqual(match?.matches, [
            { packageId: "pkg.a", text: "Søknad om tiltak" },
            { packageId: "pkg.b", text: "Søknad om tiltak" },
            { packageId: "pkg.z", text: "Søknad om tiltak." }
        ]);
    });

    it("leaves out ids the package has, duplicates, fixed ids, empty texts and texts with nothing close", () => {
        const app: [string, string][] = [
            ["pkg.a", "Tak."],
            ["app.dup", "Tak"],
            ["app.fixed", "Tak"],
            ["app.empty", " "],
            ["app.far", "Noe helt annet"],
            ["app.ok", "TAK"]
        ];
        const { text, texts } = setup(app, [["pkg.a", "Tak"]]);
        const duplicates = new Map([["app.dup", { id: "app.dup", packageIds: ["pkg.a"], replaceable: true, namedOutsideLayouts: false }]]);
        const result = findNearMatches(text, "nb", texts, duplicates, (id) => id === "app.fixed");
        assert.deepEqual(
            result.map((match) => match.idNode.value),
            ["app.ok"]
        );
        // What pkg.a shows is the app's replacement, "Tak.", which is what a layout naming it would get.
        assert.deepEqual(result[0]?.matches, [{ packageId: "pkg.a", text: "Tak." }]);
    });

    it("does not match a blank text with a blank package text", () => {
        assert.deepEqual(found([["app.blank", " "]], [["pkg.blank", ""]]), []);
    });

    it("hints every entry of an id, and nothing in a language the package has no texts in", () => {
        const { text, texts } = setup(
            [
                ["app.x", "Tak"],
                ["app.x", "Tak"]
            ],
            [["pkg.a", "tak"]]
        );
        assert.equal(findNearMatches(text, "nb", texts, new Map()).length, 2);
        assert.deepEqual(findNearMatches(text, "en", texts, new Map()), []);
    });
});
