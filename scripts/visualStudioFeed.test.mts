import { describe, it } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { FEED_FILE_NAME, feedUrl, feedXml, readFeedInput, vsixUrl } from "./visualStudioFeed.mts";

const repository = join(import.meta.dirname, "..");
const UPDATED = "2026-12-16T10:00:00Z";

/** The text of the first element with this name, wherever it is. */
function element(xml: string, name: string): string | undefined {
    return new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(xml)?.[1];
}

describe("readFeedInput", () => {
    it("takes the id and names from the Visual Studio manifest and the version from package.json", () => {
        const input = readFeedInput(repository, UPDATED);
        const manifest = readFileSync(join(repository, "visualstudio", "source.extension.vsixmanifest"), "utf8");
        const { version } = JSON.parse(readFileSync(join(repository, "package.json"), "utf8")) as { version: string };
        assert.match(input.id, /^AltinnCustomComponents\.VisualStudio\.[0-9a-f-]{36}$/);
        assert.ok(manifest.includes(`Id="${input.id}"`));
        assert.equal(input.displayName, "Altinn Custom Components");
        assert.match(input.description, /^Text resources in Altinn app layouts: .* app's texts/);
        assert.equal(input.version, version);
    });
});

describe("feedXml", () => {
    const input = { id: "Some.Id", displayName: "Name", description: 'Says <b> & "q" it\'s', version: "1.3.0", updated: UPDATED };
    const xml = feedXml(input);

    it("has one entry for the extension's id and version, pointing at the release's .vsix", () => {
        assert.equal(xml.match(/<entry>/g)?.length, 1);
        assert.equal(element(xml, "Id"), "Some.Id");
        assert.equal(element(xml, "Version"), "1.3.0");
        assert.ok(xml.includes(`<content type="application/octet-stream" src="${vsixUrl("1.3.0")}" />`));
        assert.equal(
            vsixUrl("1.3.0"),
            "https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/download/v1.3.0/altinn-studio-custom-components-visualstudio-1.3.0.vsix"
        );
        assert.equal(element(xml, "updated"), UPDATED);
    });

    it("escapes text that is not XML", () => {
        assert.equal(element(xml, "summary"), "Says &#60;b&#62; &#38; &#34;q&#34; it&#39;s");
        assert.ok(!xml.includes("<b>"));
    });

    it("is served at a fixed address under the latest release", () => {
        assert.equal(
            feedUrl(),
            `https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/latest/download/${FEED_FILE_NAME}`
        );
    });
});

describe("the release workflow", () => {
    const workflow = readFileSync(join(repository, ".github", "workflows", "release.yml"), "utf8");

    it("writes the feed and attaches the Visual Studio extension under the name the feed points at", () => {
        assert.match(workflow, /node scripts\/visualStudioFeed\.mts release/);
        assert.ok(workflow.includes('"downloads/altinn-studio-custom-components-visualstudio-$version.vsix"'));
        assert.ok(vsixUrl("$version").endsWith("/altinn-studio-custom-components-visualstudio-$version.vsix"));
    });
});

describe("running the script", () => {
    it("writes the feed into the folder it is given", () => {
        const folder = mkdtempSync(join(tmpdir(), "feed-"));
        try {
            execFileSync(process.execPath, [join(repository, "scripts", "visualStudioFeed.mts"), folder], { stdio: "pipe" });
            const xml = readFileSync(join(folder, FEED_FILE_NAME), "utf8");
            assert.equal(element(xml, "Id"), readFeedInput(repository, UPDATED).id);
            assert.match(element(xml, "updated") ?? "", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });
});
