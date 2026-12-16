# `visualstudio`

The Visual Studio extension, a proof of concept. In Altinn app layouts it offers completion of text ids, each row leading with the id's text, a hover with what an id says in each of the app's languages and where each text comes from, the id's text in grey after it (the inline preview), and a warning squiggle on an id in `resourceBindings` that neither the app nor the package has. The answers come from the language server (`../src/server.ts`, built to `../out/server.js`), which the extension starts with Node.js.

It is a classic in-process extension (MEF), not one on the newer VisualStudio.Extensibility SDK. The 0.1 proof of concept was built on that SDK, and showed that Visual Studio does not run a language server for its own JSON document type: the extension loaded and saw layouts as JSON, but Visual Studio never asked for the server. The newer SDK has no other way to add hover or completion, so the extension now adds them itself and asks the server for the answers.

It needs Visual Studio 2022 17.14 or later (Visual Studio 2026 included), and Node.js on `PATH`.

## Contents

| Path                                         | What it holds                                                                                                                                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AltinnCustomComponents.VisualStudio.csproj` | The project: the editor packages it compiles against, the language server files it ships under `server/`, and the step that keeps package assemblies out                                          |
| `source.extension.vsixmanifest`              | The extension's id, name, version and the Visual Studio versions it installs into                                                                                                                 |
| `LayoutFiles.cs`                             | Which files are layouts and app resource files (the server's rules), and positions between Visual Studio and the server                                                                           |
| `LayoutServer.cs`                            | Starts the server once, keeps its copy of each layout equal to the editor's, sends it requests, and writes the log                                                                                |
| `LayoutQuickInfoSource.cs`                   | The hover, from the server's `altinn/textInfo`                                                                                                                                                    |
| `LayoutCompletionSource.cs`                  | Completion inside a string in a layout, from the server's `textDocument/completion`: text ids with each row's details from `altinn/textInfo`, and data model paths with their types               |
| `LayoutAnnotations.cs`                       | A layout's warnings and inline previews, and the hints in an app resource file, asked for again from the server's `textDocument/diagnostic` and `textDocument/inlayHint` a moment after each edit |
| `LayoutWarningTagger.cs`                     | The warning squiggles, and grey dots for hints                                                                                                                                                    |
| `LayoutPreviewTagger.cs`                     | The inline previews, as grey text after each id                                                                                                                                                   |
| `LayoutDefinition.cs`                        | Go to definition: F12 on a known id opens Peek, and Peek Definition (Alt+F12) shows the id's entries from the server's `textDocument/definition`. Anything else is left to Visual Studio          |
| `TextElements.cs`                            | Lays out an id's texts as lines for a tooltip, since Visual Studio's tooltips cannot show Markdown                                                                                                |

Rename (F2 in VS Code and Rider) is not offered here: Visual Studio has no rename an extension can join without its Shell API, which the extension does not reference. The hints on copies of package texts in the app's resource files show here, but the quick fixes that remove them are VS Code's and Rider's only.

Visual Studio has no settings for the extension: the inline preview shows Bokmål where the app has it, cut at 40 characters, as VS Code's defaults. Everything is tied to the JSON content type and does nothing outside `App/ui/**/layouts`. Visual Studio's own JSON hover and completion (from `layout.schema.json`) work as before, beside them.

## Licences

The project compiles against Microsoft's editor packages (`Microsoft.VisualStudio.Language`, `Microsoft.VisualStudio.Language.Intellisense` and `Microsoft.VisualStudio.Text.UI.Wpf` 17.14, under Microsoft's licence for Visual Studio add-ons, which forbids shipping them) and builds with `Microsoft.VSSDK.BuildTools`. Visual Studio has the editor assemblies itself, so none of them is shipped: the project drops every package assembly from its output, and the "Visual Studio extension" workflow fails if any assembly but ours is in the `.vsix`.

## Log

The extension writes what it does to `%TEMP%\altinn-custom-components-visualstudio.log`, started afresh in each Visual Studio session: Node starting, each layout and request by file name, and failures. Only file names are written, never folders, since a path can hold the user's name. Open it by typing `%TEMP%\altinn-custom-components-visualstudio.log` in the File Explorer address bar.

## Updates

Visual Studio only offers updates for an extension it can find in a gallery. Each release has a gallery feed attached, and the latest release's copy is always at the same address, so it is added once:

1. Tools, Options, Environment, Extensions.
2. Under **Additional Extension Galleries**, choose **Add**. Set **Name** to `Altinn Custom Components` and **URL** to `https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/latest/download/altinn-studio-custom-components-visualstudio-gallery.xml`, then **Apply** and **OK**.

Visual Studio then shows a newer release under Extensions, Manage Extensions, Updates, and in its notifications, like any other extension, and installs it the next time it closes. The feed is written by [`../scripts/visualStudioFeed.mts`](../scripts/visualStudioFeed.mts) in the release workflow. Releases up to 1.2.0 have no feed, so the address gives 404 until the next release.

## Building

The `.vsix` can only be written on Windows, with Visual Studio's MSBuild. CI does it in the "Visual Studio extension" workflow and attaches it to the run as `visualstudio-extension`. To build it yourself on Windows, with Node.js 24 and Visual Studio 2022 or 2026 (with the "Visual Studio extension development" workload):

```bash
yarn install
yarn build
msbuild visualstudio/AltinnCustomComponents.VisualStudio.csproj /restore /p:Configuration=Release
```

On macOS and Linux `dotnet build visualstudio/AltinnCustomComponents.VisualStudio.csproj -p:EnableWindowsTargeting=true` compiles and checks the code, but writes no `.vsix`.

## Test sheet

For a teammate with Visual Studio. Please report the answers to each numbered question.

**Install**

1. If the 0.1 proof of concept is installed, uninstall it first: Extensions, Manage Extensions, Installed, "Altinn Custom Components" 0.1.x, Uninstall, and restart Visual Studio.
2. Download `altinn-studio-custom-components-visualstudio-<version>.vsix` from the latest release on GitHub. To test a build that is not released yet, download `visualstudio-extension` from a run of the "Visual Studio extension" workflow under the repository's Actions tab instead, and unzip it.
3. Close Visual Studio, double-click the `.vsix` and install it. Did it install? If the installer says "This extension is not installable on any currently installed products", Visual Studio is older than 17.14: update it (Help, Check for Updates, or the Visual Studio Installer) and try again.

**Hover**

4. Open a clone of an Altinn app, and a layout file such as `App/ui/form/layouts/DisplayLayout.json`.
5. Hover a text id in `resourceBindings`, such as `"resource.title"`. Does a tooltip show the id, then each language's text, and where each comes from? Take a screenshot.
6. Hover an id that does not exist, such as one you make up. Does the tooltip say it is not in the app's texts or the components package?
7. Hover a key in `resourceBindings`, such as `title`, rather than its id. Does a tooltip show the key and its component, the component's default id, and the default's texts in each language? If the key is set to that same id, does it say the line can be removed? A key that holds other keys, such as `adresse` in `custom-dispensasjon`, should list each of them on its own line.
8. Put the caret in a text id and press F12. Does Peek open below the line, showing the id's entry in `resource.nb.json`? Is the title the file's name, and does the Promote to Document button (or Ctrl+Alt+Home) open it in a tab of its own? Press F12 on a key, such as `tagName`: does Visual Studio behave as it did before the extension? Take a screenshot of Peek.

**Completion**

9. Inside the quotes of a text id in `resourceBindings`, delete the id and type a few letters of a text you know, such as `tittel`. Does a list appear with texts on the left and ids on the right? Take a screenshot.
10. Select a row. Do its details show the id's texts in every language?
11. Choose a row. Is the id put between the quotes, replacing what you typed?
12. In `dataModelBindings`, put the caret inside a binding's quotes, such as `"simpleBinding": ""`, and press Ctrl+Space. Does a list of the data model's paths appear, with each path's type on the right? Does choosing one put it between the quotes? Take a screenshot.

**Inline preview and warnings**

13. Is there grey text after each known id in the layout, showing its Bokmål text? Does it follow when you change an id to another known one?
14. Change an id in `resourceBindings` to one that does not exist. Does it get a warning squiggle after a moment, with a tooltip saying it is not in the app's texts or the components package? Does an id that does not exist in `textResourceBindings` stay without one?
15. Add an empty `resource.nn.json` to `App/config/texts` (`{ "language": "nn", "resources": [] }`), if the app has none, and give an app text in `resource.nb.json` an id the layout uses. Do grey dots appear under that id after a moment, with a tooltip saying it has no Nynorsk text? Ids from the package should get none. Remove the file again afterwards.
16. Copy a package text into the app: add an entry to `App/config/texts/resource.nb.json` with the same id and exactly the same text as the package has. Do grey dots appear under that id in the layout, with a tooltip saying the app's copy can be removed? Remove the entry again afterwards.
17. With that entry still in `resource.nb.json`, look at the file itself. Do grey dots appear under the entry's id, with a tooltip saying the package has the same Bokmål text? Does an entry whose text differs from the package's stay without them?

**Elsewhere**

18. Do Visual Studio's own JSON hovers and completions still work as before, in the layout and in an ordinary JSON file such as `appsettings.json`? Nothing from this extension should appear in `appsettings.json`.

**If nothing appears**

19. Run `node --version` in a terminal. Which version, if any?
20. Which Visual Studio version is it (Help, About Microsoft Visual Studio)?
21. Open `%TEMP%\altinn-custom-components-visualstudio.log` and send what it says. If there is no such file, say so: it means the extension never ran.
