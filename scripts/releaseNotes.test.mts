import { describe, it } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { changelogSection, installationSection, releaseNotes } from "./releaseNotes.mts";
import { languageServerAssetName, vsixAssetName } from "../src/updateCheck.ts";

const repository = join(import.meta.dirname, "..");

const changelog =
    "# Changelog\r\n\r\n## 1.10.0\r\n\r\n### New\r\n\r\nNewest.\r\n\r\n## 1.1.0\r\n\r\n### Old\r\n\r\nOlder.\r\n\r\n## 1.0.0\r\n\r\nFirst.\r\n";

describe("changelogSection", () => {
    it("takes the version's section, heading included, up to the next version", () => {
        assert.equal(changelogSection(changelog, "1.10.0"), "## 1.10.0\n\n### New\n\nNewest.");
        assert.equal(changelogSection(changelog, "1.1.0"), "## 1.1.0\n\n### Old\n\nOlder.");
    });

    it("takes the last section to the end, and matches the whole version only", () => {
        assert.equal(changelogSection(changelog, "1.0.0"), "## 1.0.0\n\nFirst.");
        assert.equal(changelogSection("## 1.0.0\n\nNo final newline.", "1.0.0"), "## 1.0.0\n\nNo final newline.");
        assert.throws(() => changelogSection(changelog, "1.1"), /has no "## 1.1" section/);
        assert.throws(() => changelogSection(changelog, "2.0.0"), /has no "## 2.0.0" section/);
    });
});

describe("installationSection", () => {
    it("names this version's three files and links the site", () => {
        const section = installationSection("2.3.4");
        assert.ok(section.startsWith("### Installation\n"));
        for (const name of [vsixAssetName("2.3.4"), languageServerAssetName("2.3.4"), "altinn-studio-custom-components-visualstudio-2.3.4.vsix"]) {
            assert.ok(section.includes(`\`${name}\``), name);
        }
        assert.ok(
            section.includes(
                "[arkitektum.github.io/altinn-studio-custom-components-editor-extensions](https://arkitektum.github.io/altinn-studio-custom-components-editor-extensions/)"
            )
        );
    });
});

describe("releaseNotes", () => {
    it("is the section, a blank line, the installation steps and a final newline", () => {
        assert.equal(releaseNotes(changelog, "1.1.0"), `## 1.1.0\n\n### Old\n\nOlder.\n\n${installationSection("1.1.0")}\n`);
    });

    it("has a section for package.json's version in the repository's own changelog", () => {
        const folder = mkdtempSync(join(tmpdir(), "release-notes-"));
        try {
            const file = join(folder, "notes", "release-notes.md");
            execFileSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", join(repository, "scripts", "releaseNotes.mts"), file]);
            const { version } = JSON.parse(readFileSync(join(repository, "package.json"), "utf8")) as { version: string };
            const notes = readFileSync(file, "utf8");
            assert.ok(notes.startsWith(`## ${version}\n`));
            assert.ok(notes.includes(installationSection(version)));
        } finally {
            rmSync(folder, { recursive: true, force: true });
        }
    });
});
