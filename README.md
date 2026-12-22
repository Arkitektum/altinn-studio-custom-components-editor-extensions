# Altinn Custom Components editor extensions

![CI](https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/actions/workflows/ci.yml/badge.svg)

Extensions for VS Code, Visual Studio and JetBrains Rider, for editing the layouts of an Altinn app in a local clone. It knows the text resources a layout can name, the app's own in `App/config/texts` and those of [`@arkitektum/altinn-studio-custom-components`](https://github.com/Arkitektum/altinn-studio-custom-components), and shows what each id says.

Downloads and install steps for each editor: [arkitektum.github.io/altinn-studio-custom-components-editor-extensions](https://arkitektum.github.io/altinn-studio-custom-components-editor-extensions/).

In layout files (`App/ui/<layout set>/layouts/*.json` and `App/ui/layouts/*.json`) the VS Code extension offers the following. Visual Studio and Rider have nearly all of it, see [Visual Studio and Rider](#visual-studio-and-rider).

- **Completion** of text ids inside `resourceBindings`, `textResourceBindings` and `["text", id]` expressions. Each row leads with the id's text and has the id beside it, and choosing a row inserts the id. Typing either the id or words from its text finds it. The selected row shows where the text comes from, and Ctrl+Space opens its full text in every language. The list can be widened by dragging its edge, and VS Code remembers the width.
- **Completion of data model paths** inside `dataModelBindings`, from the app's own model (`App/models/<dataType>.schema.json`): every path, sections included, with its type beside it, in the model's order. A layout in `App/ui/<set>/layouts` uses its set's `dataType` from `layout-sets.json`, an app without layout sets the data type in `applicationmetadata.json` with a model class, and an object binding (`{ "dataType", "field" }`) its own `dataType`, which completes to the app's models. The keys themselves are completed by the layout schema.
- **Hover** on an id, with its text in each of the app's languages and where each comes from. A text the app also has in the package is marked as repeating or replacing the package's, with the package's text beside it when they differ.
- **Hover on a `resourceBindings` key**, with the id the component shows when the layout leaves the key out, and that id's texts. A key set to its own default is pointed out, since the line can be removed. A key that holds other keys lists each one with its default. The layout schema already completes the keys a component reads, so the hover adds what the schema cannot know: the texts.
- **Hover on a component's `tagName`**, with the `dataModelBindings` keys it reads, its `resourceBindings` keys with their default ids and texts, and a link to its example in the [documentation](https://arkitektum.github.io/altinn-studio-custom-components-docs/). It reads the package's `dataModelBindingKeys.json` and `resourceBindingDefaults.json`.
- **Inline preview** of the text after each id, in the language you choose.
- **Go to definition** from an id to its entry in the app's resource file, or in the package's.
- **Find all references** (Shift+F12) of an id: every layout of the app that uses it, after its entries in the resource files. It also works on an entry's id in the app's own resource files, which shows whether a text is used at all before it is removed.
- **Rename** (F2) of an id only the app has, in every layout of the app, its footer, option lists and process, and each of its resource files. Nothing is renamed while one of the JSON files is not valid, since a use after the error would be missed. An id the package has is not renamed: the app would only rename its copy, and its layouts would lose the package's text. The new id must have the dotted shape (`a.b`) and be free in both the app and the package.
- **Warnings** for ids in `resourceBindings` that neither the app nor the package has.
- **Warnings** for `dataModelBindings` paths the data model does not have, read from the same model as the completion. An index such as `eiendom[0]` is ignored. Where the model's path list stops short, under a type that contains itself or past the depth limit, nothing is judged, and a layout whose model is not found is not checked.
- **Hints** on ids, wherever they are used, that have no text in one or more of the app's languages, in the app or the package (an empty text counts as a text), and on ids whose app text is the package's word for word in a language, since the app's copy can be removed. They show as faint dots under the id rather than a squiggle, and stay out of the Problems panel.
- **Hover in the app's resource files** on an entry's id: the same table of texts as in a layout, with the package's text where the app replaces it, and which layouts name the id. Only layouts are counted, so a text no layout names can still be used elsewhere, as a page name for one.
- **Hints in the app's resource files** on each entry whose text is the package's word for word in the file's language, with quick fixes (Ctrl+. in VS Code and Visual Studio, Alt+Enter in Rider) that remove that entry, or every such entry in the file at once. The package's text is then used instead, which is where shared texts belong. An entry whose text differs from the package's is left alone: it is a deliberate replacement.
- **Package texts under another id**: an id only the app has, whose text in each of the app's languages the package already has under an id of its own, is hinted with the package's id, on its entries in the app's resource files and in layouts. The quick fix (VS Code and Rider) switches every layout of the app to the package's id and removes the app's entries, in one change. It is offered only with the package's `textUsageRules.json`, while the app's layouts, footer and option lists are valid JSON, and when nothing but layouts names the id, since the footer, option lists and the process are not changed. Ids Altinn reads itself, page names and ids built from the form data get no hint. Visual Studio shows the hint only: its light bulb can only change the open file.
- **Package texts close to an app text**: an entry in the app's resource files whose text is close to a package text under another id, in the file's language, is hinted with up to three of the closest package ids and their texts. Close means equal after ignoring case, extra spaces and a closing `.`, `:`, `!` or `?`, and then at most one typed character in ten different. Hint only, since the wording differs.
- **Outdated components package**: a hint on the package's version in `App/package.json` when a newer one is out on npm, compared with the version the app runs. The latest version is looked up on npmjs.org once a day at most, and only once a package.json is open. VS Code and Rider only.
- **Unused entries in the app's resource files** are faded, with a hint, when nothing uses them: no layout, footer, option list or process of the app names the id, Altinn does not read it, it is not the name of one of the app's pages, and no component the app places builds it from the form data. Only ids the package does not have are judged, since an app's text for a package id is an override. The rules come from the package's `textUsageRules.json`, the same ones the Statistics dashboard's resource usage list follows, so apps on a package version without that file get no such hints. There are none while a layout, the footer or an option list is not valid JSON either, since a use after the error would be missed. There is no quick fix: an unused text may be waiting for a layout that is not written yet.

## Where the texts come from

The extension finds the app from the layout's path: the `App` folder above `ui`. It reads:

- The app's texts from `App/config/texts/resource.<lang>.json`. The app supports the languages it has a file for, as app-frontend decides, so only those are shown.
- The package's texts from the installed package, `App/node_modules/@arkitektum/altinn-studio-custom-components/dist`, or from the copy the app's build makes in `App/wwwroot/altinn-studio-custom-components` when the package is not installed. The installed package comes first because it is what the next build copies: after `npm install` of a new version the wwwroot copy is behind until the app is built again.

The app's text wins over the package's, the same rule the components and the AltinnApps texts endpoint follow. Unsaved changes to an open resource file are shown at once, and while a resource file is not valid JSON in the middle of an edit, its last valid texts are kept.

A fresh clone has neither `node_modules` nor `wwwroot` until it is built, so only the app's own texts are known until then. The hover names the package version the texts were read from.

### What it does not check

- Text ids in `textResourceBindings` and text expressions are not warned about, since app-frontend also reads its own keys (`general.edit` and the like) and literal text there.
- Expressions are not evaluated. In `textResourceBindings` the results of an `if` are taken as ids and its condition is left alone. Other expressions are only looked into for `["text", id]`.
- Variables (`{0}`) in a text are shown as written.

## Visual Studio and Rider

The same texts are in Visual Studio and JetBrains Rider, through a language server ([`src/server.ts`](src/server.ts)) that gives hover, completion, go to definition, find all references, rename, inline previews and warnings, from the same code as here. Rider starts it through LSP4IJ. Visual Studio does not run language servers for its own JSON type, so its extension starts the server itself and adds them through Visual Studio's editor API. There, go to definition opens the resource file in Peek, from where it can be promoted to a tab of its own, find all references lists the uses in Peek rather than the Find All References window, and rename is not offered: Visual Studio has no rename an extension can join without its Shell API, which this one does not use. The hints in the app's resource files show there too, with the quick fixes that remove the copies. Both are attached to each release beside the VS Code extension. Installing and updating each is described in [`visualstudio/README.md`](visualstudio/README.md) and [`rider/README.md`](rider/README.md).

## Installing in VS Code

The extension is not on the Marketplace. Each release has a `.vsix` file attached:

1. Download `altinn-studio-custom-components-vscode-<version>.vsix` from the [releases](https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases).
2. In VS Code, open the Extensions view, choose **...** at the top and then **Install from VSIX...**, and pick the file. Or run `code --install-extension altinn-studio-custom-components-vscode-<version>.vsix`.

On a Mac the `code` command is not there until you run **Shell Command: Install 'code' command in PATH** from the Command Palette in VS Code. Installing from the Extensions view works without it.

VS Code 1.100 or later is needed.

### Updates

VS Code does not update an extension installed from a file, so the extension looks for a newer release itself. Once a day, 10 seconds after VS Code starts, it asks GitHub for the latest release. If it is newer, a message offers to install it, to open its release notes, or to skip that version. **Install** downloads the release's `.vsix` and installs it over the old one, then offers to reload the window. **Altinn Custom Components: Check for Updates** in the Command Palette checks at once, also for a skipped version, and says when there is nothing newer. Pre-releases are never offered.

Turn the daily check off with `altinnCustomComponents.updateCheck.enabled`. A newer release can also be installed by hand, the same way as the first one.

Visual Studio offers updates itself once its gallery address is added, see [`visualstudio/README.md`](visualstudio/README.md#updates). In Rider the language server offers the release page of a newer release, see [`rider/README.md`](rider/README.md#updates).

## Settings

| Setting                                              | Default | What it does                                                                                                                                                                                                                |
| ---------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `altinnCustomComponents.previewLanguage`             | `nb`    | The language of the inline preview and completion details. The app's first language if it has none in this one.                                                                                                             |
| `altinnCustomComponents.inlinePreview.enabled`       | `true`  | Show the text after each id.                                                                                                                                                                                                |
| `altinnCustomComponents.inlinePreview.maxLength`     | `40`    | Cut the inline preview to this many characters.                                                                                                                                                                             |
| `altinnCustomComponents.diagnostics.enabled`         | `true`  | Warn about unknown ids in `resourceBindings` and unknown `dataModelBindings` paths, and hint at ids missing a language or copied from the package, in layouts and in the app's resource files, and at unused entries there. |
| `altinnCustomComponents.packageVersionCheck.enabled` | `true`  | Look up the components package's latest version on npm once a day, and hint in `App/package.json` when the app is on an older one.                                                                                          |
| `altinnCustomComponents.updateCheck.enabled`         | `true`  | Look for a newer release on GitHub once a day and offer to install it.                                                                                                                                                      |

VS Code's own `editor.inlayHints.enabled` also switches the inline preview off, or shows it only while a key is held.

## Related repositories

Eight repositories work together. Two families of published packages, each with the applications that use them, and an editor extension:

```text
A ──▶ B   A depends on the published package B
A ┄┄▶ B   A calls B over HTTP while running
A ··▶ B   A reads B's files on disk while running

  altinn-studio-custom-components-docs ───────────────────────────┐
         │                                                        │
         ▼                                                        ▼
  altinn-studio-custom-components ─────────────────▶ altinn-studio-custom-components-utils
     ▲          ┆
     │          ┆ Statistics page
     │          ▼
  Altinn apps   altinn-studio-custom-components-api ──┬──▶ ftpb-app-catalogue    ◀──┬── altinn-studio-api-tools
     ▲                                                └──▶ ftpb-testmotor-client ◀──┘
     ·
     · texts, and the components package the app has installed
     ·
  altinn-studio-custom-components-editor-extensions
```

| Repository                                          | Published as                                              | Depends on                                                                 | Used by                                                                                                |
| --------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `altinn-studio-custom-components-utils`             | `@arkitektum/altinn-studio-custom-components-utils`       |                                                                            | `altinn-studio-custom-components` (bundled into its `main.js`), `altinn-studio-custom-components-docs` |
| `altinn-studio-custom-components`                   | `@arkitektum/altinn-studio-custom-components`             | `altinn-studio-custom-components-utils`, `@arkitektum/client-logger`       | Altinn apps (copied into `App/wwwroot`), `altinn-studio-custom-components-docs`                        |
| `altinn-studio-custom-components-docs`              | Not published, deployed to GitHub Pages                   | `altinn-studio-custom-components`, `altinn-studio-custom-components-utils` |                                                                                                        |
| `altinn-studio-custom-components-api`               | Not published, runs locally                               | `ftpb-app-catalogue`, `ftpb-testmotor-client`                              | The Statistics page in `altinn-studio-custom-components`, over HTTP                                    |
| `altinn-studio-api-tools`                           | Not published, runs locally                               | `ftpb-app-catalogue`, `ftpb-testmotor-client`                              |                                                                                                        |
| `altinn-studio-custom-components-editor-extensions` | Not published, editor extensions attached to each release |                                                                            | Developers editing Altinn app layouts in VS Code, Visual Studio and Rider                              |
| `ftpb-app-catalogue`                                | `@arkitektum/ftpb-app-catalogue`                          |                                                                            | `altinn-studio-custom-components-api`, `altinn-studio-api-tools`                                       |
| `ftpb-testmotor-client`                             | `@arkitektum/ftpb-testmotor-client`                       |                                                                            | `altinn-studio-custom-components-api`, `altinn-studio-api-tools`                                       |

While running, `altinn-studio-custom-components-api` reads the Altinn apps' files from Altinn Studio and the components package's versions and files from npm, and `altinn-studio-api-tools` posts test data into Altinn apps running in LocalTest. Both read example data from the FtPB testmotor through `ftpb-testmotor-client`. `altinn-studio-custom-components-editor-extensions` reads an app's texts, and the resource files of the components package the app has installed, from the app's clone.

Every dependency is installed from the registry, so a change that spans repositories is released in dependency order: `altinn-studio-custom-components-utils` before `altinn-studio-custom-components`, both before `altinn-studio-custom-components-docs`, and `ftpb-app-catalogue` or `ftpb-testmotor-client` before the two applications. Each consumer then takes the new version with `yarn up <package>`.

### How the extension uses the components package

It has no dependency on the package. It reads the `resource.<lang>.json` files the package ships in `dist`, in the shape `{ "language", "resources": [{ "id", "value" }] }`, and `resourceBindingDefaults.json` (from 17.15.0), each component's resourceBindings keys as dotted paths with their default ids, from wherever the app has them. With an older package there is no hover on keys. A change to those shapes or to where the files sit in the package has to be followed here.

## Development

```bash
yarn install
yarn lint
yarn typecheck
yarn test
yarn build         # compiles src to out/
yarn package       # builds, then writes altinn-studio-custom-components-vscode-<version>.vsix
yarn format        # prettier --write
yarn format:check  # prettier --check
```

To try a change, build it and open an app clone in a VS Code window that loads the extension from this folder:

```bash
yarn build
code --extensionDevelopmentPath="$PWD" ../path/to/app-clone
```

Run `yarn build` again and reload that window (**Developer: Reload Window**) after each change.

`yarn test` runs Node's built-in test runner on the TypeScript sources. Node 24 or later is needed.

### Releasing

1. Raise `version` in `package.json`, add a section for it at the top of [`CHANGELOG.md`](CHANGELOG.md), and commit.
2. Create a GitHub release tagged `v<version>`. Its description can be left empty: the workflow writes it. The release workflow checks the tag against `package.json`, writes the release text from the version's changelog section (and stops if there is none), runs the checks and builds three files, each with the version in its name:
    - `altinn-studio-custom-components-vscode-<version>.vsix`, the VS Code extension
    - `altinn-studio-custom-components-visualstudio-<version>.vsix`, the Visual Studio extension, built on Windows by the same job as the "Visual Studio extension" workflow
    - `altinn-studio-custom-components-language-server-<version>.zip`, the language server and the LSP4IJ template for Rider

    It also writes `altinn-studio-custom-components-visualstudio-gallery.xml`, the feed Visual Studio checks for updates, without a version in its name so the latest release's copy is always at the same address.

3. After a reviewer approves the `release` environment, the workflow attaches the four files to the release and replaces its description with the changelog section followed by the installation steps for that version's files ([`scripts/releaseNotes.mts`](scripts/releaseNotes.mts)). Only that last job may write to the repository. The GitHub Pages site is rebuilt after it.

`package.json` holds the one version for all three: the Visual Studio project reads it from there too.

### Why the package is written here

Microsoft's packaging tool, `@vscode/vsce`, depends on `@vscode/vsce-sign`, which is under a proprietary Microsoft licence. [`scripts/packageVsix.mts`](scripts/packageVsix.mts) writes the `.vsix` with Node's own zlib instead: the extension under `extension/`, an `extension.vsixmanifest` and a `[Content_Types].xml`, as vsce does for an extension installed from a file.

## Licence

[MIT](./LICENSE)
