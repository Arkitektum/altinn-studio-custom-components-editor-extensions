import { after, describe, it } from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { contentTypes, packageVsix, vsixManifest, zip } from "./packageVsix.mts";
import type { Manifest } from "./packageVsix.mts";

/** Reads a zip back through its central directory, the way an unzipper does, checking each entry's checksum. */
function unzip(data: Buffer): Map<string, Buffer> {
    const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    assert.notEqual(end, -1, "no end of central directory record");
    const count = data.readUInt16LE(end + 10);
    let position = data.readUInt32LE(end + 16);
    const entries: Map<string, Buffer> = new Map();
    for (let index = 0; index < count; index++) {
        assert.equal(data.readUInt32LE(position), 0x02014b50, "central directory entry signature");
        const checksum = data.readUInt32LE(position + 16);
        const compressedSize = data.readUInt32LE(position + 20);
        const nameLength = data.readUInt16LE(position + 28);
        const localOffset = data.readUInt32LE(position + 42);
        const name = data.toString("utf8", position + 46, position + 46 + nameLength);
        assert.equal(data.readUInt32LE(localOffset), 0x04034b50, `local header signature of ${name}`);
        const localStart = localOffset + 30 + data.readUInt16LE(localOffset + 26) + data.readUInt16LE(localOffset + 28);
        const content = inflateRawSync(data.subarray(localStart, localStart + compressedSize));
        assert.equal(crc32(content), checksum, `checksum of ${name}`);
        entries.set(name, content);
        position += 46 + nameLength;
    }
    return entries;
}

const manifest: Manifest = {
    name: "my-extension",
    displayName: "Mine & yours",
    description: 'Says "hello" <loudly>',
    version: "1.2.3",
    publisher: "arkitektum",
    keywords: ["a", "b"],
    engines: { vscode: "^1.100.0" },
    repository: { url: "git+https://github.com/example/my-extension.git" }
};

describe("zip", () => {
    it("writes entries an unzipper reads back unchanged, names with non-ASCII letters included", () => {
        const entries = [
            { path: "a.txt", data: Buffer.from("first") },
            { path: "folder/æøå.json", data: Buffer.from(JSON.stringify({ x: "y".repeat(1000) })) },
            { path: "empty.md", data: Buffer.alloc(0) }
        ];
        const read = unzip(zip(entries));
        assert.deepEqual([...read.keys()], ["a.txt", "folder/æøå.json", "empty.md"]);
        for (const entry of entries) {
            assert.deepEqual(read.get(entry.path), entry.data);
        }
    });

    it("gives the same bytes for the same files", () => {
        const entries = [{ path: "a.txt", data: Buffer.from("same") }];
        assert.deepEqual(zip(entries), zip(entries));
    });
});

describe("vsixManifest", () => {
    const xml = vsixManifest(manifest);

    it("identifies the extension by name, version and publisher, with the engine it needs", () => {
        assert.match(xml, /<Identity Language="en-US" Id="my-extension" Version="1\.2\.3" Publisher="arkitektum" \/>/);
        assert.match(xml, /<Property Id="Microsoft\.VisualStudio\.Code\.Engine" Value="\^1\.100\.0" \/>/);
        assert.match(xml, /<Asset Type="Microsoft\.VisualStudio\.Code\.Manifest" Path="extension\/package\.json" Addressable="true" \/>/);
    });

    it("escapes text for XML and links the repository without the git+ prefix", () => {
        assert.match(xml, /<DisplayName>Mine &amp; yours<\/DisplayName>/);
        assert.match(xml, /Says &quot;hello&quot; &lt;loudly&gt;/);
        assert.match(xml, /Value="https:\/\/github\.com\/example\/my-extension\.git"/);
        assert.match(xml, /<Tags>a,b<\/Tags>/);
    });
});

describe("contentTypes", () => {
    it("names each file extension once", () => {
        const types = contentTypes(["extension/package.json", "extension/out/a.js", "extension/out/b.js", "extension.vsixmanifest"]);
        assert.equal(types.match(/<Default /g)?.length, 3);
        assert.match(types, /<Default Extension="\.js" ContentType="application\/javascript" \/>/);
    });

    it("refuses a file type it has no content type for", () => {
        assert.throws(() => contentTypes(["extension/icon.png"]), /No content type for \.png files/);
    });
});

describe("packageVsix", () => {
    const repository = mkdtempSync(join(tmpdir(), "package-vsix-"));
    after(() => rmSync(repository, { recursive: true, force: true }));

    it("refuses to package before a build", () => {
        writeFileSync(join(repository, "package.json"), JSON.stringify(manifest));
        assert.throws(() => packageVsix(repository), /Run `yarn build` first/);
    });

    it("packages the manifest, the README, the licence and the built JavaScript under extension/", () => {
        writeFileSync(join(repository, "README.md"), "# Readme");
        writeFileSync(join(repository, "LICENSE"), "MIT");
        mkdirSync(join(repository, "out", "nested"), { recursive: true });
        writeFileSync(join(repository, "out", "extension.js"), "exports.activate = () => {};");
        writeFileSync(join(repository, "out", "extension.js.map"), "{}");
        writeFileSync(join(repository, "out", "nested", "helper.js"), "");
        writeFileSync(join(repository, "out", "stray.d.ts"), "");

        const { fileName, data } = packageVsix(repository);
        assert.equal(fileName, "my-extension-1.2.3.vsix");
        const read = unzip(data);
        assert.deepEqual(
            [...read.keys()],
            [
                "[Content_Types].xml",
                "extension.vsixmanifest",
                "extension/package.json",
                "extension/README.md",
                "extension/LICENSE.txt",
                "extension/out/extension.js",
                "extension/out/extension.js.map",
                "extension/out/nested/helper.js"
            ]
        );
        assert.equal(read.get("extension/LICENSE.txt")?.toString(), "MIT");
        assert.match(read.get("[Content_Types].xml")?.toString() ?? "", /Extension="\.vsixmanifest"/);
    });
});
