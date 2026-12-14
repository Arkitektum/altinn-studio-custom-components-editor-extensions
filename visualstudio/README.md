# `visualstudio`

The Visual Studio extension, a proof of concept. It starts the language server (`../src/server.ts`, built to `../out/server.js`) for JSON files, and the server shows a hover on text ids in Altinn app layouts. Nothing else yet: the point is to find out whether Visual Studio gives our server layout files at all, next to its own JSON editor.

It is built with Microsoft's VisualStudio.Extensibility SDK (18.11), whose language server API Microsoft still marks experimental. It needs Visual Studio 2026 18.11 or later, and Node.js on `PATH`.

## Contents

| Path                                         | What it holds                                                                                                                                                               |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AltinnCustomComponents.VisualStudio.csproj` | The project: SDK packages, the language server files it ships under `server/`, and the licences beside them                                                                 |
| `AltinnCustomComponentsExtension.cs`         | The extension's name, publisher and version                                                                                                                                 |
| `LayoutLanguageServerProvider.cs`            | Starts `node server/server.js --stdio` for JSON documents, and gives up for the session if the server cannot start                                                          |
| `DiagnosticLog.cs`                           | Writes each step to the "Altinn Custom Components" pane in the Output window, by file name only: layouts opened, JSON documents opened, the server starting and its own log |
| `.vsextension/string-resources.json`         | The display name of the language server                                                                                                                                     |

A language server can only be tied to a document type in Visual Studio, not to a path (the build rejects a path pattern on its own), so the server gets every JSON file and answers nothing outside `App/ui/**/layouts`.

## Building

The `.vsix` can only be written on Windows. CI does it in the "Visual Studio extension" workflow and attaches it to the run as `visualstudio-extension`. To build it yourself on Windows, with Node.js 24 and the .NET 10 SDK:

```bash
yarn install
yarn build
dotnet build visualstudio/AltinnCustomComponents.VisualStudio.csproj --configuration Release
```

On macOS and Linux `dotnet build ... -p:EnableWindowsTargeting=true` compiles and checks the code, but writes no `.vsix`.

## Test sheet

For a teammate with Visual Studio 2026. Please report the answers to each numbered question.

**Install**

1. Download `visualstudio-extension` from the latest run of the "Visual Studio extension" workflow under the repository's Actions tab, and unzip it.
2. Close Visual Studio, double-click `altinn-studio-custom-components-visualstudio.vsix` and install it. Did it install? Did it ask for administrator rights? If the installer says "This extension is not installable on any currently installed products", Visual Studio is older than 18.11: update it (Help, Check for Updates, or the Visual Studio Installer) and try again.

**In a layout**

3. Open a clone of an Altinn app, and a layout file such as `App/ui/form/layouts/DisplayLayout.json`.
4. Hover a text id in `resourceBindings`, such as `"resource.title"`. Does a hover appear with a table of languages, texts and sources? Take a screenshot.
5. Does the table show as a table, or as text with `|` characters? Is `<br>` shown as text anywhere?
6. Do Visual Studio's own JSON hovers and completions (from `layout.schema.json`) still work as before in the same file?
7. Hover an id that does not exist, such as one you make up. Does a hover say it is not in the app's texts or the components package?

**Elsewhere**

8. Open an ordinary JSON file outside `App/ui/**/layouts`, such as `appsettings.json`, and hover a string. Nothing from this extension should appear. Do Visual Studio's own JSON features still work there?

**If nothing appears**

9. Run `node --version` in a terminal. Which version, if any?
10. Which Visual Studio version is it (Help, About Microsoft Visual Studio)?
11. Open View, Output, and choose "Altinn Custom Components" in the "Show output from" list. Copy everything it shows, after opening a layout and hovering an id. If that choice is missing from the list, say so: it means the extension never loaded.
