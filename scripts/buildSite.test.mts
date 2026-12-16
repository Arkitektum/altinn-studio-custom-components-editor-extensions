import { describe, it } from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { STATIC_FILES, buildSite, latestVersion, render, siteValues } from "./buildSite.mts";
import { languageServerAssetName, vsixAssetName } from "../src/updateCheck.ts";
import { FEED_FILE_NAME } from "./visualStudioFeed.mts";

const repository = join(import.meta.dirname, "..");
const RELEASES = "https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases";

describe("latestVersion", () => {
    it("takes the highest plain release, comparing each part as a number", () => {
        assert.equal(latestVersion(["v1.2.0", "v1.10.0", "v1.9.3", ""]), "1.10.0");
        assert.equal(latestVersion(["v2.0.0", "v10.0.0"]), "10.0.0");
    });

    it("leaves out pre-releases and other tags", () => {
        assert.equal(latestVersion(["v1.2.0", "v1.3.0-alpha.1", "1.4.0", "latest"]), "1.2.0");
        assert.equal(latestVersion([]), undefined);
    });
});

describe("siteValues", () => {
    it("links each editor's file in the release, named as the release workflow names it", () => {
        const values = siteValues("1.3.0");
        assert.equal(values.vscodeFile, vsixAssetName("1.3.0"));
        assert.equal(values.vscodeUrl, `${RELEASES}/download/v1.3.0/altinn-studio-custom-components-vscode-1.3.0.vsix`);
        assert.equal(values.visualStudioUrl, `${RELEASES}/download/v1.3.0/altinn-studio-custom-components-visualstudio-1.3.0.vsix`);
        assert.equal(values.languageServerFile, languageServerAssetName("1.3.0"));
        assert.equal(values.languageServerUrl, `${RELEASES}/download/v1.3.0/altinn-studio-custom-components-language-server-1.3.0.zip`);
        assert.equal(values.releaseUrl, `${RELEASES}/tag/v1.3.0`);
        assert.equal(values.galleryUrl, `${RELEASES}/latest/download/${FEED_FILE_NAME}`);
    });

    it("names the files the release workflow attaches", () => {
        const workflow = readFileSync(join(repository, ".github", "workflows", "release.yml"), "utf8");
        assert.ok(workflow.includes('"downloads/altinn-studio-custom-components-visualstudio-$version.vsix"'));
        assert.ok(workflow.includes('"altinn-studio-custom-components-language-server-$version.zip"'));
    });
});

describe("render", () => {
    it("fills each placeholder, escaped for HTML", () => {
        assert.equal(
            render('<a href="{{url}}">{{name}}</a>', { url: "https://x/?a=1&b=2", name: "<b>" }),
            '<a href="https://x/?a=1&#38;b=2">&#60;b&#62;</a>'
        );
    });

    it("fails on a placeholder without a value", () => {
        assert.throws(() => render("{{version}} {{missing}}", { version: "1.0.0" }), /\{\{missing\}\}/);
    });

    it("fills every placeholder in the page", () => {
        const page = render(readFileSync(join(repository, "site", "index.html"), "utf8"), siteValues("1.3.0"));
        assert.doesNotMatch(page, /\{\{|\}\}/);
    });
});

describe("buildSite", () => {
    it("writes the page and its files, with the version's links", () => {
        const folder = mkdtempSync(join(tmpdir(), "site-"));
        try {
            buildSite(repository, folder, "1.3.0");
            const page = readFileSync(join(folder, "index.html"), "utf8");
            for (const url of [siteValues("1.3.0").vscodeUrl, siteValues("1.3.0").visualStudioUrl, siteValues("1.3.0").languageServerUrl]) {
                assert.ok(page.includes(`href="${url}"`), url);
            }
            assert.ok(page.includes(siteValues("1.3.0").galleryUrl));
            // Every file the page loads from beside itself has to be there, whatever STATIC_FILES says.
            const linked = [...page.matchAll(/(?:href|src)="([\w.-]+\.(?:css|js))"/g)].map((match) => match[1]!);
            assert.deepEqual(linked.sort(), [...STATIC_FILES].sort());
            for (const file of linked) {
                assert.ok(existsSync(join(folder, file)), file);
            }
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });

    it("runs from the command line with a version", () => {
        const folder = mkdtempSync(join(tmpdir(), "site-"));
        try {
            execFileSync(process.execPath, [join(repository, "scripts", "buildSite.mts"), folder, "2.0.0"], { stdio: "pipe" });
            assert.match(readFileSync(join(folder, "index.html"), "utf8"), /Version 2\.0\.0\./);
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });
});

describe("the Pages workflow", () => {
    it("builds the site after the release workflow, or by hand, and deploys it", () => {
        const workflow = readFileSync(join(repository, ".github", "workflows", "pages.yml"), "utf8");
        assert.match(workflow, /workflows: \["Attach extensions to release"\]/);
        assert.match(workflow, /workflow_dispatch:/);
        assert.match(workflow, /node scripts\/buildSite\.mts _site/);
        const release = readFileSync(join(repository, ".github", "workflows", "release.yml"), "utf8");
        assert.match(release, /^name: Attach extensions to release$/m);
    });
});
