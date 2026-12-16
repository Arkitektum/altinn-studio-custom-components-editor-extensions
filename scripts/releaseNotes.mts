/**
 * Writes a release's text from its section in CHANGELOG.md, with an Installation section naming this version's files,
 * as the release notes have always ended. The release workflow writes it into the release once a reviewer approves, so
 * the changelog is the one place a release is described. A version without a section in the changelog fails the release
 * before anything is built.
 *
 *     node scripts/releaseNotes.mts <file>
 */
import { dirname, resolve } from "node:path";
import { languageServerAssetName, vsixAssetName } from "../src/updateCheck.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SITE_URL = "https://arkitektum.github.io/altinn-studio-custom-components-editor-extensions/";

/** The version's section of the changelog, its `## <version>` heading included, without the blank lines around it. */
export function changelogSection(changelog: string, version: string): string {
    const lines = changelog.split(/\r?\n/);
    const start = lines.findIndex((line) => line.trim() === `## ${version}`);
    if (start === -1) {
        throw new Error(`CHANGELOG.md has no "## ${version}" section.`);
    }
    const next = lines.findIndex((line, index) => index > start && line.startsWith("## "));
    return lines
        .slice(start, next === -1 ? lines.length : next)
        .join("\n")
        .trim();
}

/** How to install each of this version's files, the last section of every release's text. */
export function installationSection(version: string): string {
    return `### Installation

Downloads and the full steps for each editor are on [${SITE_URL.replace(/^https:\/\/|\/$/g, "")}](${SITE_URL}).

- **VS Code:** download \`${vsixAssetName(version)}\`. In the Extensions view, choose **...** and **Install from VSIX...**, and pick the file. It installs over the version you have. An installed 1.3.0 or later also offers it in a notification.
- **Visual Studio:** close Visual Studio and double-click \`altinn-studio-custom-components-visualstudio-${version}.vsix\`, or update from the Extensions window once the release feed is added under **Additional Extension Galleries**.
- **Rider:** unzip \`${languageServerAssetName(version)}\` over the old \`language-server\` folder, then restart the server from the Language Servers tool window or restart Rider. The template and the working directory stay as they are.`;
}

/** The release's whole text: the changelog section, then the installation steps. */
export function releaseNotes(changelog: string, version: string): string {
    return `${changelogSection(changelog, version)}\n\n${installationSection(version)}\n`;
}

if (import.meta.main) {
    const file = process.argv[2];
    if (!file) {
        console.error("Usage: node scripts/releaseNotes.mts <file>");
        process.exit(1);
    }
    const repository = resolve(import.meta.dirname, "..");
    const { version } = JSON.parse(readFileSync(resolve(repository, "package.json"), "utf8")) as { version: string };
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, releaseNotes(readFileSync(resolve(repository, "CHANGELOG.md"), "utf8"), version));
    console.log(`Wrote ${file}`);
}
