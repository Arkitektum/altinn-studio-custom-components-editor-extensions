/**
 * Packages the built extension as a .vsix, the file VS Code installs from ("Install from VSIX..." or
 * `code --install-extension`).
 *
 * Microsoft's packaging tool, @vscode/vsce, depends on @vscode/vsce-sign, which is under a proprietary licence, so this
 * script writes the package itself. A .vsix is a zip file holding the extension under `extension/`, an
 * `extension.vsixmanifest` describing it, and a `[Content_Types].xml` naming the file types inside. This writes the same
 * three parts vsce writes for an extension that is installed from the file rather than from the Marketplace.
 *
 * Run `yarn package` after `yarn build`. The result is `<name>-<version>.vsix` in the repository root.
 */
import { crc32, deflateRawSync } from "node:zlib";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

export interface Manifest {
    name: string;
    displayName?: string;
    description?: string;
    version: string;
    publisher: string;
    license?: string;
    keywords?: string[];
    categories?: string[];
    engines: { vscode: string };
    repository?: { url?: string };
    bugs?: { url?: string };
    homepage?: string;
}

export interface ZipEntry {
    path: string;
    data: Buffer;
}

const CONTENT_TYPES: Record<string, string> = {
    ".js": "application/javascript",
    ".json": "application/json",
    ".map": "application/json",
    ".md": "text/markdown",
    ".txt": "text/plain",
    ".vsixmanifest": "text/xml"
};

/** The files that go into the package, relative to the repository root, and where each goes inside it. */
export function collectFiles(repository: string): { source: string; target: string }[] {
    const out = join(repository, "out");
    if (!existsSync(out)) {
        throw new Error("There is no out folder. Run `yarn build` first.");
    }
    const built = walk(out)
        .filter((path) => path.endsWith(".js") || path.endsWith(".js.map"))
        .map((path) => ({ source: path, target: `extension/out/${relative(out, path).split(sep).join("/")}` }));
    return [
        { source: join(repository, "package.json"), target: "extension/package.json" },
        { source: join(repository, "README.md"), target: "extension/README.md" },
        { source: join(repository, "LICENSE"), target: "extension/LICENSE.txt" },
        ...built
    ];
}

/** The `extension.vsixmanifest` for a package.json, as vsce writes it for a local install. */
export function vsixManifest(manifest: Manifest): string {
    const properties: [string, string][] = [
        ["Microsoft.VisualStudio.Code.Engine", manifest.engines.vscode],
        ["Microsoft.VisualStudio.Code.ExtensionDependencies", ""],
        ["Microsoft.VisualStudio.Code.ExtensionPack", ""],
        ["Microsoft.VisualStudio.Code.ExtensionKind", "workspace"],
        ["Microsoft.VisualStudio.Code.LocalizedLanguages", ""],
        ["Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown", "true"],
        ["Microsoft.VisualStudio.Services.Content.Pricing", "Free"]
    ];
    const repository = manifest.repository?.url?.replace(/^git\+/, "");
    if (repository) {
        properties.push(["Microsoft.VisualStudio.Services.Links.Source", repository], ["Microsoft.VisualStudio.Services.Links.GitHub", repository]);
    }
    if (manifest.bugs?.url) {
        properties.push(["Microsoft.VisualStudio.Services.Links.Support", manifest.bugs.url]);
    }
    if (manifest.homepage) {
        properties.push(["Microsoft.VisualStudio.Services.Links.Learn", manifest.homepage]);
    }
    return [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">',
        "  <Metadata>",
        `    <Identity Language="en-US" Id="${xml(manifest.name)}" Version="${xml(manifest.version)}" Publisher="${xml(manifest.publisher)}" />`,
        `    <DisplayName>${xml(manifest.displayName ?? manifest.name)}</DisplayName>`,
        `    <Description xml:space="preserve">${xml(manifest.description ?? "")}</Description>`,
        `    <Tags>${xml((manifest.keywords ?? []).join(","))}</Tags>`,
        `    <Categories>${xml((manifest.categories ?? ["Other"]).join(","))}</Categories>`,
        "    <GalleryFlags>Public</GalleryFlags>",
        "    <Properties>",
        ...properties.map(([id, value]) => `      <Property Id="${xml(id)}" Value="${xml(value)}" />`),
        "    </Properties>",
        "    <License>extension/LICENSE.txt</License>",
        "  </Metadata>",
        "  <Installation>",
        '    <InstallationTarget Id="Microsoft.VisualStudio.Code" />',
        "  </Installation>",
        "  <Dependencies />",
        "  <Assets>",
        '    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />',
        '    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />',
        '    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />',
        "  </Assets>",
        "</PackageManifest>",
        ""
    ].join("\n");
}

/** The `[Content_Types].xml` naming the type of every file extension in the package. */
export function contentTypes(paths: string[]): string {
    const extensions = [...new Set(paths.map((path) => extname(path)).filter((extension) => extension !== ""))].sort();
    const defaults = extensions.map((extension) => {
        const type = CONTENT_TYPES[extension];
        if (!type) {
            throw new Error(`No content type for ${extension} files. Add one to CONTENT_TYPES.`);
        }
        return `<Default Extension="${xml(extension)}" ContentType="${type}" />`;
    });
    return [
        '<?xml version="1.0" encoding="utf-8"?>',
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults.join("")}</Types>`,
        ""
    ].join("\n");
}

/**
 * A zip archive of the entries, deflated. Every entry gets the same fixed timestamp (1 January 1980, the earliest a zip
 * can hold), so the same files always give the same bytes.
 */
export function zip(entries: ZipEntry[]): Buffer {
    const DOS_TIME = 0;
    const DOS_DATE = (0 << 9) | (1 << 5) | 1;
    const UTF8_NAMES = 0x0800;
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.path, "utf8");
        const compressed = deflateRawSync(entry.data, { level: 9 });
        const checksum = crc32(entry.data);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(UTF8_NAMES, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(DOS_TIME, 10);
        local.writeUInt16LE(DOS_DATE, 12);
        local.writeUInt32LE(checksum, 14);
        local.writeUInt32LE(compressed.length, 18);
        local.writeUInt32LE(entry.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        locals.push(local, name, compressed);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(UTF8_NAMES, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(DOS_TIME, 12);
        central.writeUInt16LE(DOS_DATE, 14);
        central.writeUInt32LE(checksum, 16);
        central.writeUInt32LE(compressed.length, 20);
        central.writeUInt32LE(entry.data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt32LE(offset, 42);
        centrals.push(central, name);

        offset += local.length + name.length + compressed.length;
    }
    const directory = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

/** Builds the whole package for the repository and answers its file name and contents. */
export function packageVsix(repository: string): { fileName: string; data: Buffer; entries: string[] } {
    const manifest = JSON.parse(readFileSync(join(repository, "package.json"), "utf8")) as Manifest;
    const files = collectFiles(repository);
    const entries: ZipEntry[] = [
        { path: "extension.vsixmanifest", data: Buffer.from(vsixManifest(manifest)) },
        ...files.map((file) => ({ path: file.target, data: readFileSync(file.source) }))
    ];
    entries.unshift({ path: "[Content_Types].xml", data: Buffer.from(contentTypes(entries.map((entry) => entry.path))) });
    return { fileName: `${manifest.name}-${manifest.version}.vsix`, data: zip(entries), entries: entries.map((entry) => entry.path) };
}

function walk(folder: string): string[] {
    return readdirSync(folder)
        .sort()
        .flatMap((name) => {
            const path = join(folder, name);
            return statSync(path).isDirectory() ? walk(path) : [path];
        });
}

function xml(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

if (import.meta.main) {
    const repository = join(import.meta.dirname, "..");
    const { fileName, data, entries } = packageVsix(repository);
    writeFileSync(join(repository, fileName), data);
    console.log(`Wrote ${fileName} (${entries.length} files, ${(data.length / 1024).toFixed(1)} KB)`);
}
