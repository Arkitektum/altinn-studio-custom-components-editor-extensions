import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { describeSource, hoverMarkdown, languageName, missingMessage, shortText } from "./presentation.ts";

describe("shortText", () => {
    it("keeps a short text as it is", () => {
        assert.equal(shortText("Søknad om tillatelse", 40), "Søknad om tillatelse");
    });

    it("puts the text on one line", () => {
        assert.equal(shortText("  First line\n   second\tline ", 40), "First line second line");
    });

    it("cuts a long text to the limit with an ellipsis", () => {
        const short = shortText("Opplysninger om tiltakshaver og ansvarlig søker", 20);
        assert.equal(short, "Opplysninger om til…");
        assert.equal(short.length, 20);
    });
});

describe("describeSource", () => {
    it("names the package version when it is known", () => {
        assert.equal(describeSource({ language: "nb", value: "x", source: "package" }, "17.15.0"), "From the components package 17.15.0");
        assert.equal(describeSource({ language: "nb", value: "x", source: "package" }, undefined), "From the components package");
    });

    it("tells an app text apart from one that repeats or replaces the package's", () => {
        assert.equal(describeSource({ language: "nb", value: "x", source: "app" }, "1.0.0"), "From the app");
        assert.equal(
            describeSource({ language: "nb", value: "x", source: "app", packageValue: "x" }, "1.0.0"),
            "From the app, same as the package 1.0.0"
        );
        assert.equal(
            describeSource({ language: "nb", value: "x", source: "app", packageValue: "y" }, "1.0.0"),
            "From the app, replaces the package 1.0.0"
        );
    });
});

describe("hoverMarkdown", () => {
    it("lists each language's text and source in a table", () => {
        const markdown = hoverMarkdown(
            {
                id: "resource.title",
                values: [
                    { language: "nb", value: "Tittel | med strek", source: "app", packageValue: "Gammel" },
                    { language: "en", value: "", source: "package" }
                ]
            },
            "17.15.0"
        );
        assert.equal(
            markdown,
            [
                "**resource.title**",
                "",
                "| Language | Text | Source |",
                "| --- | --- | --- |",
                "| Bokmål | Tittel \\| med strek<br>Package: Gammel | From the app, replaces the package 17.15.0 |",
                "| English | _(empty)_ | From the components package 17.15.0 |"
            ].join("\n")
        );
    });

    it("escapes Markdown and HTML in texts and keeps line breaks", () => {
        const markdown = hoverMarkdown({ id: "a_b.c", values: [{ language: "nn", value: "<b>*x*</b>\nnext", source: "app" }] }, undefined);
        assert.match(markdown, /^\*\*a\\_b\.c\*\*/);
        assert.match(markdown, /\| Nynorsk \| \\<b\\>\\\*x\\\*\\<\/b\\><br>next \| From the app \|/);
    });
});

describe("missingMessage and languageName", () => {
    it("say what is missing and name the three app languages", () => {
        assert.match(missingMessage("resource.x"), /^"resource\.x" is not in the app's texts or in the components package/);
        assert.deepEqual(["nb", "nn", "en", "se"].map(languageName), ["Bokmål", "Nynorsk", "English", "se"]);
    });
});
