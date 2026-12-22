import { after, describe, it } from "node:test";
import { join, sep } from "node:path";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";

import { TextStore, findAppFolder, findPackageFolder, findResourceFile, isLayoutPath } from "./textStore.ts";

const root = mkdtempSync(join(tmpdir(), "text-store-"));
after(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, content: unknown): string {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 4));
    return path;
}

function resources(language: string, entries: Record<string, string>): unknown {
    return { language, resources: Object.entries(entries).map(([id, value]) => ({ id, value })) };
}

/** An app folder with a layout, so each test starts from its own app. */
function makeApp(name: string): { app: string; layout: string } {
    const app = join(root, name, "App");
    const layout = write(join(app, "ui", "form", "layouts", "Page.json"), { data: { layout: [] } });
    return { app, layout };
}

describe("findAppFolder", () => {
    it("answers the App folder above ui, with or without layout sets", () => {
        assert.equal(findAppFolder(["", "repo", "App", "ui", "form", "layouts", "Page.json"].join(sep)), ["", "repo", "App"].join(sep));
        assert.equal(findAppFolder(["", "repo", "App", "ui", "layouts", "Page.json"].join(sep)), ["", "repo", "App"].join(sep));
    });

    it("takes the innermost App/ui and answers undefined outside an app", () => {
        assert.equal(findAppFolder(["", "App", "ui", "x", "App", "ui", "layouts", "P.json"].join(sep)), ["", "App", "ui", "x", "App"].join(sep));
        assert.equal(findAppFolder(["", "repo", "src", "layouts", "Page.json"].join(sep)), undefined);
    });
});

describe("isLayoutPath", () => {
    it("takes json files in a layouts folder under App/ui, and nothing else", () => {
        for (const path of [
            ["", "r", "App", "ui", "form", "layouts", "Page.json"],
            ["", "r", "App", "ui", "layouts", "Page.JSON"]
        ]) {
            assert.equal(isLayoutPath(path.join(sep)), true, path.join("/"));
        }
        for (const path of [
            ["", "r", "App", "ui", "form", "Settings.json"],
            ["", "r", "App", "ui", "form", "layouts", "notes.md"],
            ["", "r", "App", "config", "texts", "resource.nb.json"],
            ["", "r", "src", "layouts", "Page.json"]
        ]) {
            assert.equal(isLayoutPath(path.join(sep)), false, path.join("/"));
        }
    });
});

describe("findResourceFile", () => {
    it("finds the app and language of App/config/texts/resource.<lang>.json", () => {
        const app = join(sep, "repos", "my-app", "App");
        assert.deepEqual(findResourceFile(join(app, "config", "texts", "resource.nb.json")), { appFolder: app, language: "nb" });
        assert.deepEqual(findResourceFile(join(app, "config", "texts", "resource.en-GB.json"))?.language, "en-GB");
    });

    it("ignores the package's copies and other files", () => {
        const app = join(sep, "repos", "my-app", "App");
        for (const path of [
            join(app, "wwwroot", "altinn-studio-custom-components", "resource.nb.json"),
            join(app, "config", "texts", "other.json"),
            join(app, "config", "resource.nb.json"),
            join(app, "other", "texts", "resource.nb.json"),
            join(app, "config", "other", "resource.nb.json"),
            join(sep, "repos", "my-app", "Other", "config", "texts", "resource.nb.json"),
            join("config", "texts", "resource.nb.json")
        ]) {
            assert.equal(findResourceFile(path), undefined, path);
        }
    });
});

describe("findPackageFolder", () => {
    it("prefers the installed package, which the next build copies, over the wwwroot copy", () => {
        const { app } = makeApp("both");
        write(join(app, "wwwroot", "altinn-studio-custom-components", "package.json"), { version: "17.0.0" });
        write(join(app, "node_modules", "@arkitektum", "altinn-studio-custom-components", "package.json"), { version: "17.15.0" });
        write(join(app, "node_modules", "@arkitektum", "altinn-studio-custom-components", "dist", "resource.nb.json"), resources("nb", {}));
        assert.deepEqual(findPackageFolder(app), {
            location: "node_modules",
            folder: join(app, "node_modules", "@arkitektum", "altinn-studio-custom-components", "dist"),
            version: "17.15.0"
        });
    });

    it("uses the wwwroot copy when the package is not installed, and answers undefined when neither is there", () => {
        const { app } = makeApp("wwwroot-only");
        assert.equal(findPackageFolder(app), undefined);
        write(join(app, "wwwroot", "altinn-studio-custom-components", "package.json"), { version: "17.1.0" });
        assert.deepEqual(findPackageFolder(app), {
            location: "wwwroot",
            folder: join(app, "wwwroot", "altinn-studio-custom-components"),
            version: "17.1.0"
        });
    });
});

describe("TextStore", () => {
    it("reads files that start with a byte order mark as if they did not", () => {
        const { app, layout } = makeApp("bom");
        const file = write(join(app, "config", "texts", "resource.nb.json"), `\uFEFF${JSON.stringify(resources("nb", { "app.own": "Egen" }))}`);
        const store = new TextStore();
        assert.equal(store.readText(file)?.[0], "{");
        const { texts } = store.forLayout(layout)!;
        assert.equal(texts.get("app.own")?.values[0]?.value, "Egen");
    });

    it("merges the app's texts with the package's", () => {
        const { app, layout } = makeApp("merge");
        write(join(app, "config", "texts", "resource.nb.json"), resources("nb", { "resource.own": "Egen", "resource.shared": "Appens" }));
        write(join(app, "config", "texts", "not-a-resource.json"), {});
        write(
            join(app, "wwwroot", "altinn-studio-custom-components", "resource.nb.json"),
            resources("nb", { "resource.shared": "Pakkens", "resource.pkg": "Pakke" })
        );
        write(join(app, "wwwroot", "altinn-studio-custom-components", "resource.en.json"), resources("en", { "resource.pkg": "Package" }));
        write(join(app, "wwwroot", "altinn-studio-custom-components", "package.json"), { version: "17.15.0" });

        const found = new TextStore().forLayout(layout);
        assert.equal(found?.appFolder, app);
        assert.deepEqual(found?.texts.languages, ["nb"]);
        assert.deepEqual(found?.texts.ids, ["resource.own", "resource.pkg", "resource.shared"]);
        assert.equal(found?.texts.get("resource.shared")?.values[0]?.value, "Appens");
        assert.equal(found?.texts.packageVersion, "17.15.0");
    });

    it("answers undefined for a file outside an app", () => {
        assert.equal(new TextStore().forLayout(join(root, "elsewhere", "Page.json")), undefined);
    });

    it("reads a file again only after it changes", () => {
        const { app, layout } = makeApp("reread");
        const path = write(join(app, "config", "texts", "resource.nb.json"), resources("nb", { "a.b": "First" }));
        const store = new TextStore();
        const first = store.forLayout(layout)?.texts;
        assert.equal(store.forLayout(layout)?.texts, first, "an unchanged app should be answered from the cache");

        write(path, resources("nb", { "a.b": "Second, longer" }));
        utimesSync(path, new Date(), new Date(Date.now() + 5000));
        const second = store.forLayout(layout)?.texts;
        assert.notEqual(second, first);
        assert.equal(second?.get("a.b")?.values[0]?.value, "Second, longer");
    });

    it("reads unsaved changes from an open document", () => {
        const { app, layout } = makeApp("open");
        const path = write(join(app, "config", "texts", "resource.nb.json"), resources("nb", { "a.b": "Saved" }));
        let open = { text: JSON.stringify(resources("nb", { "a.b": "Unsaved" })), version: 1 };
        const store = new TextStore({ openDocument: (candidate) => (candidate === path ? open : undefined) });
        assert.equal(store.forLayout(layout)?.texts.get("a.b")?.values[0]?.value, "Unsaved");

        open = { text: JSON.stringify(resources("nb", { "a.b": "Edited again" })), version: 2 };
        assert.equal(store.forLayout(layout)?.texts.get("a.b")?.values[0]?.value, "Edited again");
    });

    it("reads the package's resourceBindings defaults, again after they change, and leaves out a missing or invalid file", () => {
        const { app, layout } = makeApp("defaults");
        const folder = join(app, "wwwroot", "altinn-studio-custom-components");
        write(join(folder, "package.json"), { version: "17.16.3" });
        const store = new TextStore();
        assert.equal(store.forLayout(layout)?.bindingDefaults, undefined);

        const path = write(join(folder, "resourceBindingDefaults.json"), { "custom-a": { title: "a.title" } });
        assert.deepEqual(store.forLayout(layout)?.bindingDefaults, { "custom-a": { title: "a.title" } });

        write(path, { "custom-a": { title: null } });
        utimesSync(path, new Date(), new Date(Date.now() + 5000));
        assert.deepEqual(store.forLayout(layout)?.bindingDefaults, { "custom-a": { title: null } });

        write(path, ["not", "defaults"]);
        utimesSync(path, new Date(), new Date(Date.now() + 10000));
        assert.equal(store.forLayout(layout)?.bindingDefaults, undefined);
    });

    it("reads the package's text usage rules, again after they change, and leaves out a missing or invalid file", () => {
        const { app, layout } = makeApp("usage-rules");
        const folder = join(app, "wwwroot", "altinn-studio-custom-components");
        write(join(folder, "package.json"), { version: "17.17.0" });
        const store = new TextStore();
        assert.equal(store.forLayout(layout)?.usageRules, undefined);

        const path = write(join(folder, "textUsageRules.json"), { answeredByAltinn: ["appName"], formDataResourceIdPatterns: {} });
        assert.deepEqual([...(store.forLayout(layout)?.usageRules?.answeredByAltinn ?? [])], ["appName"]);

        write(path, { answeredByAltinn: ["appOwner"], formDataResourceIdPatterns: {} });
        utimesSync(path, new Date(), new Date(Date.now() + 5000));
        assert.deepEqual([...(store.forLayout(layout)?.usageRules?.answeredByAltinn ?? [])], ["appOwner"]);

        write(path, ["not", "rules"]);
        utimesSync(path, new Date(), new Date(Date.now() + 10000));
        assert.equal(store.forLayout(layout)?.usageRules, undefined);
    });

    it("reads the files that can name a text id: layouts, footer, option lists and process, from the editor when open", () => {
        const { app, layout } = makeApp("use-sources");
        const store = new TextStore();
        assert.deepEqual(store.textUseSources(app), {
            layouts: [{ path: layout, text: JSON.stringify({ data: { layout: [] } }, null, 4) }],
            optionLists: []
        });

        const footer = write(join(app, "ui", "footer.json"), { footer: [] });
        write(join(app, "options", "b.json"), "[2]");
        write(join(app, "options", "a.json"), "[1]");
        write(join(app, "options", "notes.txt"), "not a list");
        write(join(app, "config", "process", "process.bpmn"), "<definitions/>");
        const open = new TextStore({ openDocument: (path) => (path === footer ? { text: "unsaved", version: 1 } : undefined) });
        const sources = open.textUseSources(app);
        assert.deepEqual(sources.footer, { path: footer, text: "unsaved" });
        assert.deepEqual(sources.optionLists, [
            { path: join(app, "options", "a.json"), text: "[1]" },
            { path: join(app, "options", "b.json"), text: "[2]" }
        ]);
        assert.deepEqual(sources.process, { path: join(app, "config", "process", "process.bpmn"), text: "<definitions/>" });

        const unsaved = join(app, "ui", "form", "layouts", "Unsaved.json");
        const opened = new TextStore({ openDocument: (path) => (path === unsaved ? { text: "{}", version: 1 } : undefined) });
        assert.ok(opened.textUseSources(app, unsaved).layouts.some(({ path }) => path === unsaved));
    });

    it("reads the layout set's data model, an object binding's own, and again after it changes", () => {
        const { app } = makeApp("models");
        const layout = write(join(app, "ui", "form", "layouts", "Page.json"), { data: { layout: [] } });
        write(join(app, "ui", "layout-sets.json"), { sets: [{ id: "form", dataType: "Main" }] });
        write(join(app, "models", "Other.schema.json"), { properties: { b: { type: "number" } } });
        const main = write(join(app, "models", "Main.schema.json"), { properties: { a: { type: "string" } } });
        write(join(app, "models", "Beta.schema.json"), {});
        write(join(app, "models", "Main.xsd"), "<xs:schema/>");
        const store = new TextStore();

        assert.deepEqual(store.modelFor(layout), { dataType: "Main", paths: [{ path: "a", type: "string" }] });
        assert.equal(store.modelFor(layout)?.paths, store.modelFor(layout)?.paths, "an unchanged model should be answered from the cache");
        assert.deepEqual(store.modelFor(layout, "Other")?.paths, [{ path: "b", type: "number" }]);
        assert.deepEqual(store.modelDataTypes(layout), ["Beta", "Main", "Other"]);

        write(main, { properties: { c: { type: "boolean" } } });
        utimesSync(main, new Date(), new Date(Date.now() + 5000));
        assert.deepEqual(store.modelFor(layout)?.paths, [{ path: "c", type: "boolean" }]);
    });

    it("answers a model that is not valid JSON with the paths it last had, and without any when it never was", () => {
        const { app, layout } = makeApp("models-invalid");
        write(join(app, "ui", "layout-sets.json"), { sets: [{ id: "form", dataType: "Main" }] });
        const main = write(join(app, "models", "Main.schema.json"), '{ "properties": ');
        const store = new TextStore();
        let seconds = 5;
        const change = (content: unknown) => {
            write(main, content);
            utimesSync(main, new Date(), new Date(Date.now() + 1000 * seconds++));
        };
        assert.equal(store.modelFor(layout), undefined);
        assert.equal(store.modelFor(layout), undefined, "also when asked again");
        change({ properties: { a: { type: "string" } } });
        assert.deepEqual(store.modelFor(layout)?.paths, [{ path: "a", type: "string" }]);
        change('{ "properties": { "b": ');
        assert.deepEqual(store.modelFor(layout)?.paths, [{ path: "a", type: "string" }]);
        change({ properties: { b: { type: "number" } } });
        assert.deepEqual(store.modelFor(layout)?.paths, [{ path: "b", type: "number" }]);
    });

    it("uses applicationmetadata.json without layout sets, and finds no model that is missing or outside App/models", () => {
        const { app, layout } = makeApp("models-plain");
        const flat = write(join(app, "ui", "layouts", "Page.json"), { data: { layout: [] } });
        write(join(app, "config", "applicationmetadata.json"), { dataTypes: [{ id: "Main", appLogic: { classRef: "Altinn.App.Models.Main" } }] });
        write(join(app, "models", "Main.schema.json"), { properties: { a: { type: "string" } } });
        write(join(app, "secret.schema.json"), { properties: { leaked: { type: "string" } } });
        const store = new TextStore();

        assert.equal(store.modelFor(flat)?.dataType, "Main");
        assert.equal(store.modelFor(layout), undefined, "the form set is not in a layout-sets.json");
        assert.equal(store.modelFor(flat, "Missing"), undefined);
        for (const dataType of ["../secret", "..", ".", "a/b", "a\\b"]) {
            assert.equal(store.modelFor(flat, dataType), undefined, dataType);
        }
        assert.equal(store.modelFor(join(root, "elsewhere", "Page.json")), undefined);
        assert.deepEqual(store.modelDataTypes(join(root, "elsewhere", "Page.json")), []);
        assert.deepEqual(new TextStore().modelDataTypes(makeApp("no-models").layout), []);
    });

    it("lists every layout of the app, in each layout set and without one, with open documents' text", () => {
        const { app, layout } = makeApp("layouts");
        const other = write(join(app, "ui", "pdf", "layouts", "Pdf.json"), { data: { layout: [] } });
        const flat = write(join(app, "ui", "layouts", "Flat.json"), { data: { layout: [] } });
        write(join(app, "ui", "form", "layouts", "notes.txt"), "not a layout");
        write(join(app, "ui", "layout-sets.json"), { sets: [] });
        const store = new TextStore({ openDocument: (path) => (path === other ? { text: "unsaved", version: 2 } : undefined) });
        const found = store.appLayouts(layout);
        assert.deepEqual(
            found.map((entry) => entry.path),
            [layout, flat, other]
        );
        assert.equal(found[2]?.text, "unsaved");
        assert.deepEqual(store.appLayouts(join(root, "elsewhere", "Page.json")), []);
        const unsaved = join(app, "ui", "form", "layouts", "New.json");
        const withUnsaved = new TextStore({ openDocument: (path) => (path === unsaved ? { text: "new", version: 1 } : undefined) }).appLayouts(
            unsaved
        );
        assert.deepEqual(
            withUnsaved.map((entry) => entry.path),
            [unsaved, layout, flat, other]
        );
    });

    it("keeps the last valid texts of a file while it is invalid in the middle of an edit", () => {
        const { app, layout } = makeApp("invalid");
        const path = write(join(app, "config", "texts", "resource.nb.json"), resources("nb", { "a.b": "Valid" }));
        let open = { text: JSON.stringify(resources("nb", { "a.b": "Valid" })), version: 1 };
        const store = new TextStore({ openDocument: (candidate) => (candidate === path ? open : undefined) });
        assert.equal(store.forLayout(layout)?.texts.get("a.b")?.values[0]?.value, "Valid");

        open = { text: '{ "resources": [ { "id": "a.b", "value": "Half', version: 2 };
        const texts = store.forLayout(layout)?.texts;
        assert.equal(texts?.get("a.b")?.values[0]?.value, "Valid");
        assert.deepEqual(texts?.problems, []);
    });
});
