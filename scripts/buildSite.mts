/**
 * Builds the GitHub Pages site from `site/`: the page with the release's version and download links filled in, and its
 * stylesheet and script beside it. The "Pages" workflow runs it after each release.
 *
 *     node scripts/buildSite.mts <folder> [version]
 *
 * Without a version it takes the highest `vX.Y.Z` tag, so the links point at files that are attached to a release.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

import { feedUrl } from "./visualStudioFeed.mts";

const REPOSITORY_URL = "https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions";

/** The files copied as they are, beside the page. */
export const STATIC_FILES = ["style.css", "tabs.js"];

/** The highest plain release version among the tags, or undefined when there is none. Pre-releases are left out. */
export function latestVersion(tags: string[]): string | undefined {
    const versions = tags
        .map((tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim()))
        .filter((match) => match !== null)
        .map((match) => [Number(match[1]), Number(match[2]), Number(match[3])]);
    versions.sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!);
    return versions.at(-1)?.join(".");
}

/** What the page's placeholders are filled with for a version. */
export function siteValues(version: string) {
    const download = `${REPOSITORY_URL}/releases/download/v${version}`;
    const vscodeFile = `altinn-studio-custom-components-vscode-${version}.vsix`;
    const visualStudioFile = `altinn-studio-custom-components-visualstudio-${version}.vsix`;
    const languageServerFile = `altinn-studio-custom-components-language-server-${version}.zip`;
    return {
        version,
        releaseUrl: `${REPOSITORY_URL}/releases/tag/v${version}`,
        vscodeFile,
        vscodeUrl: `${download}/${vscodeFile}`,
        visualStudioFile,
        visualStudioUrl: `${download}/${visualStudioFile}`,
        languageServerFile,
        languageServerUrl: `${download}/${languageServerFile}`,
        galleryUrl: feedUrl()
    };
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** Fills each `{{name}}`, escaped for HTML. A name without a value is an error, so no placeholder reaches the site. */
export function render(template: string, values: Record<string, string>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
        const value = values[name];
        if (value === undefined) {
            throw new Error(`site/index.html has {{${name}}}, which has no value.`);
        }
        return escapeHtml(value);
    });
}

export function buildSite(repository: string, folder: string, version: string): void {
    const site = join(repository, "site");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "index.html"), render(readFileSync(join(site, "index.html"), "utf8"), siteValues(version)));
    for (const file of STATIC_FILES) {
        copyFileSync(join(site, file), join(folder, file));
    }
}

if (import.meta.main) {
    const [folder, given] = process.argv.slice(2);
    if (!folder) {
        console.error("Usage: node scripts/buildSite.mts <folder> [version]");
        process.exit(1);
    }
    const repository = resolve(import.meta.dirname, "..");
    const version = given ?? latestVersion(execFileSync("git", ["tag", "--list", "v*"], { cwd: repository, encoding: "utf8" }).split("\n"));
    if (!version) {
        console.error("No vX.Y.Z tag found. Fetch the tags, or give the version.");
        process.exit(1);
    }
    buildSite(repository, folder, version);
    console.log(`Built the site for ${version} in ${folder}`);
}
