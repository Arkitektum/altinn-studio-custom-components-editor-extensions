import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, parse, sep } from "node:path";

import type { AppFile, TextUsageRules, TextUseSources } from "./unusedTexts.ts";
import type { AppTexts, ResourceFile } from "./appTexts.ts";
import { RESOURCE_FILE_PATTERN, buildAppTexts } from "./appTexts.ts";
import { layoutDataType, modelPaths, parseModel } from "./dataModels.ts";
import type { BindingDefaults } from "./bindingKeys.ts";
import type { DataModelBindingKeys } from "./componentHover.ts";
import type { ModelPath } from "./dataModels.ts";
import { parseBindingDefaults } from "./bindingKeys.ts";
import { parseDataModelBindingKeys } from "./componentHover.ts";
import { parseTextUsageRules } from "./unusedTexts.ts";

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
/** The `dataModelBindings` keys each component reads. */
const BINDING_KEYS_FILE = "dataModelBindingKeys.json";
/** The package's rules for which texts are in use without a layout naming them, published after 17.16.0. */
const TEXT_USAGE_RULES_FILE = "textUsageRules.json";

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
 * The `App` folder and language of one of an app's own resource files, `App/config/texts/resource.<lang>.json`.
 * Undefined for any other file.
 */
export function findResourceFile(filePath: string): { appFolder: string; language: string } | undefined {
    const { root } = parse(filePath);
    const segments = filePath.slice(root.length).split(/[\\/]/);
    const language = RESOURCE_FILE_PATTERN.exec(segments[segments.length - 1] ?? "")?.[1];
    const [app, config, texts] = segments.slice(-4, -1);
    return language && app === "App" && config === "config" && texts === "texts"
        ? { appFolder: root + segments.slice(0, -3).join(sep), language }
        : undefined;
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

/**
 * What a layout's app gives it: the merged texts, and the package's resourceBindings defaults, text usage rules and
 * dataModelBindings keys when it has them.
 */
export interface LayoutTexts {
    texts: AppTexts;
    appFolder: string;
    packageFolder?: PackageFolder;
    bindingDefaults?: BindingDefaults;
    usageRules?: TextUsageRules;
    bindingKeys?: DataModelBindingKeys;
}

/**
 * Reads and merges an app's texts on demand, and reads them again only when a file changes: each request compares the
 * files' modification times and open document versions with those it last read.
 */
export class TextStore {
    private readonly options: TextStoreOptions;
    private readonly cache: Map<string, { signature: string; result: LayoutTexts }> = new Map();
    /** The paths of each data model read, with the stamp of the file they were read from. */
    private readonly models: Map<string, { stamp: string; paths: ModelPath[] | undefined }> = new Map();
    /** The last text of each file that parsed as JSON, used while a file is invalid in the middle of an edit. */
    private readonly lastValid: Map<string, string> = new Map();

    constructor(options: TextStoreOptions = {}) {
        this.options = options;
    }

    /** The texts for the app a layout belongs to, or undefined when the layout is not in an app. */
    forLayout(layoutPath: string): LayoutTexts | undefined {
        const appFolder = findAppFolder(layoutPath);
        return appFolder ? this.forApp(appFolder) : undefined;
    }

    /** The texts of the app whose `App` folder this is. */
    forApp(appFolder: string): LayoutTexts {
        const packageFolder = findPackageFolder(appFolder);
        const appPaths = listResourceFiles(join(appFolder, "config", "texts"));
        const packagePaths = packageFolder ? listResourceFiles(packageFolder.folder) : [];
        const defaultsPath = packageFolder ? join(packageFolder.folder, BINDING_DEFAULTS_FILE) : undefined;
        const rulesPath = packageFolder ? join(packageFolder.folder, TEXT_USAGE_RULES_FILE) : undefined;
        const keysPath = packageFolder ? join(packageFolder.folder, BINDING_KEYS_FILE) : undefined;
        const watched = [...appPaths, ...packagePaths, ...(defaultsPath && rulesPath && keysPath ? [defaultsPath, rulesPath, keysPath] : [])];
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
        const rulesText = rulesPath ? this.readText(rulesPath) : undefined;
        const usageRules = rulesText === undefined ? undefined : parseTextUsageRules(rulesText);
        const keysText = keysPath ? this.readText(keysPath) : undefined;
        const bindingKeys = keysText === undefined ? undefined : parseDataModelBindingKeys(keysText);
        const result: LayoutTexts = {
            texts,
            appFolder,
            ...(packageFolder ? { packageFolder } : {}),
            ...(bindingDefaults ? { bindingDefaults } : {}),
            ...(usageRules ? { usageRules } : {}),
            ...(bindingKeys ? { bindingKeys } : {})
        };
        this.cache.set(appFolder, { signature, result });
        return result;
    }

    /**
     * The paths of the data model a layout's bindings name: the model of `dataType` when an object binding names one,
     * otherwise the layout's own data type. Undefined when the data type or its `App/models/<dataType>.schema.json` is
     * not found. A model that is not valid JSON, as while it is being edited, is answered with the paths it had when it
     * last was, or undefined when it has not been: no paths would make every binding an unknown one.
     */
    modelFor(layoutPath: string, dataType?: string): { dataType: string; paths: ModelPath[] } | undefined {
        const appFolder = findAppFolder(layoutPath);
        if (!appFolder) {
            return undefined;
        }
        const type =
            dataType ??
            layoutDataType(
                layoutSetOf(layoutPath, appFolder),
                this.readText(join(appFolder, "ui", "layout-sets.json")),
                this.readText(join(appFolder, "config", "applicationmetadata.json"))
            );
        // A data type from a layout is part of a file name, so it may not lead out of the models folder.
        if (!type || !SAFE_DATA_TYPE.test(type)) {
            return undefined;
        }
        const path = join(appFolder, "models", `${type}.schema.json`);
        const stamp = this.fileStamp(path);
        if (stamp === "missing") {
            return undefined;
        }
        const cached = this.models.get(path);
        let paths = cached?.paths;
        if (cached?.stamp !== stamp) {
            const model = parseModel(this.readText(path));
            paths = model ? modelPaths(model) : paths;
            this.models.set(path, { stamp, paths });
        }
        return paths && { dataType: type, paths };
    }

    /**
     * Every layout of the app a layout belongs to, in all its layout sets (`App/ui/<set>/layouts/*.json`) or in
     * `App/ui/layouts`, with its current text, sorted by path. The layout itself is always among them.
     */
    appLayouts(layoutPath: string): { path: string; text: string }[] {
        const appFolder = findAppFolder(layoutPath);
        return appFolder ? this.layoutsOfApp(appFolder, layoutPath) : [];
    }

    /** Every layout of the app in `appFolder`, as {@link appLayouts}, with `extra` added when it is not saved yet. */
    layoutsOfApp(appFolder: string, extra?: string): { path: string; text: string }[] {
        const ui = join(appFolder, "ui");
        // `App/ui/layouts`, and `layouts` in each layout set. Anything else in `App/ui` has no `layouts` under it.
        const folders = [join(ui, "layouts"), ...listFiles(ui, () => true).map((set) => join(set, "layouts"))];
        const paths = folders.flatMap((folder) => listFiles(folder, (name) => /\.json$/i.test(name)));
        // The layout asked about may be open but not saved yet.
        if (extra !== undefined && !paths.includes(extra)) {
            paths.push(extra);
        }
        return this.appFiles(paths.sort());
    }

    /** The files that can be read, with their current text. */
    private appFiles(paths: string[]): AppFile[] {
        return paths.flatMap((path) => {
            const text = this.readText(path);
            return text === undefined ? [] : [{ path, text }];
        });
    }

    /** The files of the app in `appFolder` that can name a text id: its layouts, as {@link layoutsOfApp}, footer, option lists and process. */
    textUseSources(appFolder: string, extra?: string): TextUseSources {
        const [footer] = this.appFiles([join(appFolder, "ui", "footer.json")]);
        const [process] = this.appFiles([join(appFolder, "config", "process", "process.bpmn")]);
        return {
            layouts: this.layoutsOfApp(appFolder, extra),
            ...(footer === undefined ? {} : { footer }),
            optionLists: this.appFiles(listFiles(join(appFolder, "options"), (name) => /\.json$/i.test(name))),
            ...(process === undefined ? {} : { process })
        };
    }

    /** The data types the app of a layout has a model for, from the `*.schema.json` files in `App/models`. */
    modelDataTypes(layoutPath: string): string[] {
        const appFolder = findAppFolder(layoutPath);
        if (!appFolder) {
            return [];
        }
        try {
            return readdirSync(join(appFolder, "models"))
                .filter((name) => name.endsWith(MODEL_SUFFIX))
                .map((name) => name.slice(0, -MODEL_SUFFIX.length))
                .sort();
        } catch {
            return [];
        }
    }

    /**
     * The current text of a file, from the editor when it is open there. A byte order mark a file starts with is left
     * out, as the editors leave it out of the text they show: JSON may not start with one, and a position in the text
     * is then the same whether the file is open or not.
     */
    readText(path: string): string | undefined {
        const open = this.options.openDocument?.(path);
        if (open) {
            return open.text;
        }
        try {
            return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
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

const MODEL_SUFFIX = ".schema.json";
/** A data type id: letters, digits, `_`, `-` and `.`, never a path. */
const SAFE_DATA_TYPE = /^(?!\.\.?$)[A-Za-z0-9_.-]+$/;

/** The layout set of a layout, the folder in `App/ui/<set>/layouts`, or undefined for `App/ui/layouts`. */
function layoutSetOf(layoutPath: string, appFolder: string): string | undefined {
    const segments = layoutPath.slice(appFolder.length).split(/[\\/]/).filter(Boolean);
    return segments.length === 4 && segments[0] === "ui" && segments[2] === "layouts" ? segments[1] : undefined;
}

function listFiles(folder: string, include: (name: string) => boolean): string[] {
    try {
        return readdirSync(folder)
            .filter(include)
            .sort()
            .map((name) => join(folder, name));
    } catch {
        return [];
    }
}

function listResourceFiles(folder: string): string[] {
    return listFiles(folder, (name) => RESOURCE_FILE_PATTERN.test(name));
}

function readVersion(packageJsonPath: string): string | undefined {
    try {
        const { version } = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown };
        return typeof version === "string" ? version : undefined;
    } catch {
        return undefined;
    }
}
