import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, parse, sep } from "node:path";

import type { AppTexts, ResourceFile } from "./appTexts.ts";
import { RESOURCE_FILE_PATTERN, buildAppTexts } from "./appTexts.ts";
import type { BindingDefaults } from "./bindingKeys.ts";
import { parseBindingDefaults } from "./bindingKeys.ts";

/** The text of a file open in the editor, which may hold changes not saved yet, and a number that changes with it. */
export interface OpenDocument {
    text: string;
    version: number;
}

export interface TextStoreOptions {
    /** The open document at the path, or undefined when it is not open. */
    openDocument?: (path: string) => OpenDocument | undefined;
}

/** Where the package files were read from: the installed package, or the copy the app's build puts in wwwroot. */
export type PackageLocation = "node_modules" | "wwwroot";

export interface PackageFolder {
    location: PackageLocation;
    folder: string;
    version?: string;
}

const PACKAGE_NAME = "@arkitektum/altinn-studio-custom-components";
const WWWROOT_FOLDER = "altinn-studio-custom-components";
/** The package's default id for each resourceBindings key, published since 17.15.0. */
const BINDING_DEFAULTS_FILE = "resourceBindingDefaults.json";

/**
 * The `App` folder of the app a layout belongs to: the folder above `ui` in `App/ui/<layout set>/layouts/<page>.json`
 * (or `App/ui/layouts/<page>.json`). Undefined for a file outside an app.
 */
export function findAppFolder(filePath: string): string | undefined {
    const { root } = parse(filePath);
    const segments = filePath.slice(root.length).split(/[\\/]/);
    for (let index = segments.length - 2; index >= 0; index--) {
        if (segments[index] === "App" && segments[index + 1] === "ui") {
            return root + segments.slice(0, index + 1).join(sep);
        }
    }
    return undefined;
}

/**
 * Whether the file is a layout page: a `.json` file in a `layouts` folder under an app's `App/ui`. The same files the VS
 * Code extension's document selector picks, for editors that cannot be told a path pattern.
 */
export function isLayoutPath(filePath: string): boolean {
    const segments = filePath.split(/[\\/]/);
    return (
        findAppFolder(filePath) !== undefined && segments[segments.length - 2] === "layouts" && /\.json$/i.test(segments[segments.length - 1] ?? "")
    );
}

/**
 * Where the app's components package texts are. The installed package comes first, since it is what the app's next
 * build copies into wwwroot: after a package update the wwwroot copy is behind until the app is built again. The wwwroot
 * copy is used when the package is not installed.
 */
export function findPackageFolder(appFolder: string): PackageFolder | undefined {
    const installed = join(appFolder, "node_modules", ...PACKAGE_NAME.split("/"));
    if (existsSync(join(installed, "dist"))) {
        return { location: "node_modules", folder: join(installed, "dist"), version: readVersion(join(installed, "package.json")) };
    }
    const copied = join(appFolder, "wwwroot", WWWROOT_FOLDER);
    if (existsSync(copied)) {
        return { location: "wwwroot", folder: copied, version: readVersion(join(copied, "package.json")) };
    }
    return undefined;
}

/** What a layout's app gives it: the merged texts, and the package's resourceBindings defaults when it has them. */
export interface LayoutTexts {
    texts: AppTexts;
    appFolder: string;
    packageFolder?: PackageFolder;
    bindingDefaults?: BindingDefaults;
}

/**
 * Reads and merges an app's texts on demand, and reads them again only when a file changes: each request compares the
 * files' modification times and open document versions with those it last read.
 */
export class TextStore {
    private readonly options: TextStoreOptions;
    private readonly cache: Map<string, { signature: string; result: LayoutTexts }> = new Map();
    /** The last text of each file that parsed as JSON, used while a file is invalid in the middle of an edit. */
    private readonly lastValid: Map<string, string> = new Map();

    constructor(options: TextStoreOptions = {}) {
        this.options = options;
    }

    /** The texts for the app a layout belongs to, or undefined when the layout is not in an app. */
    forLayout(layoutPath: string): LayoutTexts | undefined {
        const appFolder = findAppFolder(layoutPath);
        if (!appFolder) {
            return undefined;
        }
        const packageFolder = findPackageFolder(appFolder);
        const appPaths = listResourceFiles(join(appFolder, "config", "texts"));
        const packagePaths = packageFolder ? listResourceFiles(packageFolder.folder) : [];
        const defaultsPath = packageFolder ? join(packageFolder.folder, BINDING_DEFAULTS_FILE) : undefined;
        const watched = defaultsPath ? [...appPaths, ...packagePaths, defaultsPath] : [...appPaths, ...packagePaths];
        const signature = JSON.stringify([packageFolder, ...watched.map((path) => [path, this.fileStamp(path)])]);
        const cached = this.cache.get(appFolder);
        if (cached?.signature === signature) {
            return cached.result;
        }
        const texts = buildAppTexts({
            appFiles: this.readFiles(appPaths),
            packageFiles: this.readFiles(packagePaths),
            packageVersion: packageFolder?.version
        });
        const defaultsText = defaultsPath ? this.readText(defaultsPath) : undefined;
        const bindingDefaults = defaultsText === undefined ? undefined : parseBindingDefaults(defaultsText);
        const result: LayoutTexts = {
            texts,
            appFolder,
            ...(packageFolder ? { packageFolder } : {}),
            ...(bindingDefaults ? { bindingDefaults } : {})
        };
        this.cache.set(appFolder, { signature, result });
        return result;
    }

    /** The current text of a file, from the editor when it is open there. */
    readText(path: string): string | undefined {
        const open = this.options.openDocument?.(path);
        if (open) {
            return open.text;
        }
        try {
            return readFileSync(path, "utf8");
        } catch {
            return undefined;
        }
    }

    private readFiles(paths: string[]): ResourceFile[] {
        const files: ResourceFile[] = [];
        for (const path of paths) {
            const language = RESOURCE_FILE_PATTERN.exec(parse(path).base)?.[1];
            const text = this.readText(path);
            if (!language || text === undefined) {
                continue;
            }
            files.push({ language, path, text: this.validOrLast(path, text) });
        }
        return files;
    }

    private validOrLast(path: string, text: string): string {
        try {
            JSON.parse(text);
            this.lastValid.set(path, text);
            return text;
        } catch {
            return this.lastValid.get(path) ?? text;
        }
    }

    private fileStamp(path: string): string {
        const open = this.options.openDocument?.(path);
        if (open) {
            return `open:${open.version}`;
        }
        try {
            const stats = statSync(path);
            return `${stats.mtimeMs}:${stats.size}`;
        } catch {
            return "missing";
        }
    }
}

function listResourceFiles(folder: string): string[] {
    try {
        return readdirSync(folder)
            .filter((name) => RESOURCE_FILE_PATTERN.test(name))
            .sort()
            .map((name) => join(folder, name));
    } catch {
        return [];
    }
}

function readVersion(packageJsonPath: string): string | undefined {
    try {
        const { version } = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown };
        return typeof version === "string" ? version : undefined;
    } catch {
        return undefined;
    }
}
