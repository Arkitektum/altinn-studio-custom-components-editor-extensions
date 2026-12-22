# `visualstudio`

The Visual Studio extension. In Altinn app layouts it offers completion of text ids, each row leading with the id's text, and of `dataModelBindings` paths, a hover with what an id says in each of the app's languages and where each text comes from, a hover on `resourceBindings` keys with the component's default, the id's text in grey after it (the inline preview), go to definition (F12, in Peek) into the app's resource files, find all references (Shift+F12, in Peek) of an id across the app's layouts, also from an entry in the app's resource files, a warning squiggle on an id in `resourceBindings` that neither the app nor the package has and on a `dataModelBindings` path the data model does not have, and hints on missing translations, on app texts that copy the package's and on app texts the package has under another id. In the app's resource files, hovering an entry's id shows its texts and the layouts that name it, and entries that copy the package's text, that nothing uses or that are close to a package text get a hint. The answers come from the language server (`../src/server.ts`, built to `../out/server.js`), which the extension starts with Node.js.

It is a classic in-process extension (MEF), not one on the newer VisualStudio.Extensibility SDK. The first version, 0.1, was built on that SDK, and showed that Visual Studio does not run a language server for its own JSON document type: the extension loaded and saw layouts as JSON, but Visual Studio never asked for the server. The newer SDK has no other way to add hover or completion, so the extension now adds them itself and asks the server for the answers.

It needs Visual Studio 2022 17.14 or later (Visual Studio 2026 included), and Node.js on `PATH`.

## Installing

1. Download `altinn-studio-custom-components-visualstudio-<version>.vsix` from the latest release on GitHub.
2. Close Visual Studio, double-click the `.vsix` and install it. If the installer says "This extension is not installable on any currently installed products", Visual Studio is older than 17.14: update it (Help, Check for Updates, or the Visual Studio Installer) and try again.
3. If version 0.1 is installed, uninstall it: Extensions, Manage Extensions, Installed, "Altinn Custom Components" 0.1.x, Uninstall. It has a different id, so it is not replaced.

## Updates

Visual Studio only offers updates for an extension it can find in a gallery. Each release has a gallery feed attached, and the latest release's copy is always at the same address, so it is added once:

1. Tools, Options, Environment, Extensions.
2. Under **Additional Extension Galleries**, choose **Add**. Set **Name** to `Altinn Custom Components` and **URL** to `https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/latest/download/altinn-studio-custom-components-visualstudio-gallery.xml`, then **Apply** and **OK**.

Visual Studio then shows a newer release under Extensions, Manage Extensions, Updates, and in its notifications, like any other extension, and installs it the next time it closes. The feed is written by [`../scripts/visualStudioFeed.mts`](../scripts/visualStudioFeed.mts) in the release workflow. Releases up to 1.2.0 have no feed, so the address gives 404 until the next release.

## Contents

| Path                                         | What it holds                                                                                                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AltinnCustomComponents.VisualStudio.csproj` | The project: the editor packages it compiles against, the language server files it ships under `server/`, and the step that keeps package assemblies out                                                        |
| `source.extension.vsixmanifest`              | The extension's id, name, version and the Visual Studio versions it installs into                                                                                                                               |
| `LayoutFiles.cs`                             | Which files are layouts and app resource files (the server's rules), and positions between Visual Studio and the server                                                                                         |
| `LayoutServer.cs`                            | Starts the server once, keeps its copy of each open file equal to the editor's until it is closed, sends it requests, and writes the log                                                                        |
| `LayoutQuickFixes.cs`                        | The light bulb (Ctrl+.) on copies of package texts in the app's resource files, from the server's `textDocument/codeAction`                                                                                     |
| `LayoutQuickInfoSource.cs`                   | The hover in layouts and in the app's resource files, from the server's `altinn/textInfo`                                                                                                                       |
| `LayoutCompletionSource.cs`                  | Completion inside a string in a layout, from the server's `textDocument/completion`: text ids with each row's details from `altinn/textInfo`, and data model paths with their types                             |
| `LayoutAnnotations.cs`                       | A layout's warnings and inline previews, and the hints in an app resource file, asked for again from the server's `textDocument/diagnostic` and `textDocument/inlayHint` a moment after each edit               |
| `LayoutWarningTagger.cs`                     | The warning squiggles, and grey dots for hints                                                                                                                                                                  |
| `LayoutPreviewTagger.cs`                     | The inline previews, as grey text after each id                                                                                                                                                                 |
| `LayoutDefinition.cs`                        | Go to definition and find all references in Peek: F12 on a known id shows its entries from `textDocument/definition`, Shift+F12 its uses from `textDocument/references`. Anything else is left to Visual Studio |
| `TextElements.cs`                            | Lays out an id's texts as lines for a tooltip, since Visual Studio's tooltips cannot show Markdown                                                                                                              |

Rename (F2 in VS Code and Rider) is not offered here: Visual Studio has no rename an extension can join without its Shell API, which the extension does not reference. The hints on copies of package texts in the app's resource files show here, with the light bulb (Ctrl+.) that removes that entry or every copy in the file in one undoable change. The hints on unused entries show as the same grey dots there, not faded.

Visual Studio has no settings for the extension: the inline preview shows Bokmål where the app has it, cut at 40 characters, as VS Code's defaults. Everything is tied to the JSON content type and does nothing outside layouts (`App/ui/**/layouts`) and the app's own resource files (`App/config/texts`). Visual Studio's own JSON hover and completion (from `layout.schema.json`) work as before, beside them.

## Licences

The project compiles against Microsoft's editor packages (`Microsoft.VisualStudio.Language`, `Microsoft.VisualStudio.Language.Intellisense` and `Microsoft.VisualStudio.Text.UI.Wpf` 17.14, under Microsoft's licence for Visual Studio add-ons, which forbids shipping them) and builds with `Microsoft.VSSDK.BuildTools`. Visual Studio has the editor assemblies itself, so none of them is shipped: the project drops every package assembly from its output, and the "Visual Studio extension" workflow fails if any assembly but ours is in the `.vsix`.

## Log

The extension writes what it does to `%TEMP%\altinn-custom-components-visualstudio.log`, started afresh in each Visual Studio session: Node starting, each layout and request by file name, and failures. Only file names are written, never folders, since a path can hold the user's name. Open it by typing `%TEMP%\altinn-custom-components-visualstudio.log` in the File Explorer address bar.

## Building

The `.vsix` can only be written on Windows, with Visual Studio's MSBuild. CI does it in the "Visual Studio extension" workflow and attaches it to the run as `visualstudio-extension`. To build it yourself on Windows, with Node.js 24 and Visual Studio 2022 or 2026 (with the "Visual Studio extension development" workload):

```bash
yarn install
yarn build
msbuild visualstudio/AltinnCustomComponents.VisualStudio.csproj /restore /p:Configuration=Release
```

On macOS and Linux `dotnet build visualstudio/AltinnCustomComponents.VisualStudio.csproj -p:EnableWindowsTargeting=true` compiles and checks the code, but writes no `.vsix`.

## Troubleshooting

If nothing appears in a layout:

1. Run `node --version` in a terminal. If it prints no version, install Node.js: the extension needs it on `PATH`.
2. Check the Visual Studio version (Help, About Microsoft Visual Studio). It needs 17.14 or later.
3. Open `%TEMP%\altinn-custom-components-visualstudio.log` (see [Log](#log)). If there is no such file, the extension never ran.
