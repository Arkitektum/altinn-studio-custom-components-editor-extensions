/**
 * Writes the Atom feed Visual Studio reads as a private gallery, so an installed extension is offered updates. It names
 * this release's Visual Studio extension, under the id in source.extension.vsixmanifest and package.json's version. The
 * release workflow attaches it to each release under one fixed name, so
 * `releases/latest/download/<FEED_FILE_NAME>` always gives the newest one: that is the address people add in Visual Studio.
 *
 *     node scripts/visualStudioFeed.mts <folder>
 */
import { join, resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

export const FEED_FILE_NAME = "altinn-studio-custom-components-visualstudio-gallery.xml";

const REPOSITORY_URL = "https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions";

export interface FeedInput {
    id: string;
    displayName: string;
    description: string;
    version: string;
    /** When the feed was written, as an ISO date. */
    updated: string;
}

export function vsixUrl(version: string): string {
    return `${REPOSITORY_URL}/releases/download/v${version}/altinn-studio-custom-components-visualstudio-${version}.vsix`;
}

export function feedUrl(): string {
    return `${REPOSITORY_URL}/releases/latest/download/${FEED_FILE_NAME}`;
}

function escapeXml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/** The text of one of the manifest's elements, or its Identity's attribute, unescaped from XML. */
function manifestValue(manifest: string, pattern: RegExp, what: string): string {
    const match = pattern.exec(manifest);
    if (!match?.[1]) {
        throw new Error(`No ${what} in source.extension.vsixmanifest.`);
    }
    return match[1]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&");
}

export function readFeedInput(repository: string, updated: string): FeedInput {
    const manifest = readFileSync(join(repository, "visualstudio", "source.extension.vsixmanifest"), "utf8");
    const { version } = JSON.parse(readFileSync(join(repository, "package.json"), "utf8")) as { version: string };
    return {
        id: manifestValue(manifest, /<Identity\s[^>]*\bId="([^"]+)"/, "Identity Id"),
        displayName: manifestValue(manifest, /<DisplayName>([^<]+)<\/DisplayName>/, "DisplayName"),
        description: manifestValue(manifest, /<Description[^>]*>([^<]+)<\/Description>/, "Description"),
        version,
        updated
    };
}

/** The feed in the format of Microsoft's "Create an Atom feed for a private gallery", with one entry. */
export function feedXml(input: FeedInput): string {
    const id = escapeXml(input.id);
    return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">${escapeXml(input.displayName)}</title>
  <id>${escapeXml(feedUrl())}</id>
  <updated>${input.updated}</updated>
  <entry>
    <id>${id}</id>
    <title type="text">${escapeXml(input.displayName)}</title>
    <summary type="text">${escapeXml(input.description)}</summary>
    <published>${input.updated}</published>
    <updated>${input.updated}</updated>
    <author>
      <name>Arkitektum AS</name>
    </author>
    <link rel="alternate" href="${escapeXml(`${REPOSITORY_URL}/releases/tag/v${input.version}`)}" />
    <content type="application/octet-stream" src="${escapeXml(vsixUrl(input.version))}" />
    <Vsix xmlns="http://schemas.microsoft.com/developer/vsx-syndication-schema/2010" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
      <Id>${id}</Id>
      <Version>${escapeXml(input.version)}</Version>
      <References />
      <Rating xsi:nil="true" />
      <RatingCount xsi:nil="true" />
      <DownloadCount xsi:nil="true" />
    </Vsix>
  </entry>
</feed>
`;
}

if (import.meta.main) {
    const folder = process.argv[2];
    if (!folder) {
        console.error("Usage: node scripts/visualStudioFeed.mts <folder>");
        process.exit(1);
    }
    const repository = resolve(import.meta.dirname, "..");
    mkdirSync(folder, { recursive: true });
    const path = join(folder, FEED_FILE_NAME);
    writeFileSync(path, feedXml(readFeedInput(repository, new Date().toISOString().replace(/\.\d+Z$/, "Z"))));
    console.log(`Wrote ${path}`);
}
