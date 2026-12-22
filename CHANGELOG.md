# Changelog

## 1.4.1

Fixes for renaming text ids, switching to the package's id, unused hints and files that are not valid JSON.

### Renaming and switching ids

- Renaming a text id now also renames it in the footer, the option lists and the process, and in every entry with the id in a resource file. It is refused, with the file named, while one of the files that can name the id is not valid JSON.
- Switching a text to the package's id also switches the label, description and help text of options written in a layout. The switch is not offered while a layout, the footer or an option list is not valid JSON.

### Unused entries

- Texts that Altinn's own components show outside `textResourceBindings` count as used, such as the column headers of tables, lists and subforms, tab titles and the texts of cards.
- Nothing is called unused while a layout, the footer or an option list is not valid JSON, since what comes after the error is not read.
- The hints follow the file on disk again when a file is closed without saving, in Visual Studio too.

### Problems shown

- A data model that is not valid JSON, for example while it is being edited, no longer gives a warning on every data model binding.
- The problems of a layout closed right after an edit no longer come back.
- Resource files and layouts that start with a byte order mark are read.

## 1.4.0

Runs in untrusted folders, points app texts to the package's own, hovers on a component's tagName, and says when an app's components package is outdated.

### Works in untrusted folders

VS Code no longer turns the extension off in folders that are not trusted (Restricted Mode), so it no longer needs "Enable (Workspace)" in every project. It only reads the app's layout, resource and data model files and never runs anything from the folder.

### Package texts under another id

An id only the app has, whose text in each of the app's languages the components package already has under an id of its own, gets a hint naming the package's id, on its entries in the app's resource files and wherever a layout names it. In VS Code and Rider a quick fix switches every layout of the app to the package's id and removes the app's entries for its own, in one change. The fix is offered only when the package's `textUsageRules.json` is there and nothing but layouts names the id: an id the footer, an option list or the process also names keeps the hint, which says to change those by hand, and an id Altinn reads itself, a page name or an id a placed component builds from the form data gets no hint. Visual Studio shows the hints without the fix, since its light bulb can only change the open file.

### Package texts close to an app text

An entry in the app's resource files whose text is close to one the components package has under an id of its own, in the file's language, gets a hint naming up to three of the closest package ids with their texts. Close means the same after ignoring case, extra spaces and a closing `.`, `:`, `!` or `?`, and then at most one typed character in ten different, so a text under ten characters must match exactly. Only ids the app alone has are compared, and not those with the hint above or those the app cannot switch. There is no quick fix: the wording differs, so whether the package's text says what the app means is for the developer to decide. The hint shows in all three editors.

### Hover on a component's tagName

Hovering a custom component's `tagName` in a layout shows what the components package publishes about it: the `dataModelBindings` keys it reads (required, exactly one of a group, optional, and those it no longer reads with what replaced them), each `resourceBindings` key it reads with its default id and that id's text, and a link to its example in the documentation. The bindings come from the package's `dataModelBindingKeys.json` and the text keys from `resourceBindingDefaults.json`, so an app on a package without one of them gets the rest. In Visual Studio the hover is plain text and the link is shown as an address.

### Outdated components package

An app's `App/package.json` gets a hint on the version of `@arkitektum/altinn-studio-custom-components` when a newer one is out on npm. The version compared is the one the app runs, from `node_modules` or the `wwwroot` copy, or the one written in package.json when neither is there. The latest version is looked up on npmjs.org once a day at most, a request of a few bytes that needs no token, and only once a package.json is open. The setting `altinnCustomComponents.packageVersionCheck.enabled` turns it off, as does `{ "packageVersionCheck": false }` in the language server's initialization options in Rider. Visual Studio does not show it, since its extension only looks at layouts and resource files.

## 1.3.0

Find all references, more help in the app's resource files, warnings for data model paths, and update notifications in all three editors.

### Find all references

Shift+F12 in VS Code and Visual Studio, Alt+F7 in Rider, on a text id in a layout or on an entry's id in one of the app's resource files. It lists every layout of the app that names the id, in all its layout sets, after the id's entries in the resource files its texts come from. In Visual Studio the list opens in Peek.

### Hover in the app's resource files

Hovering an entry's id in `App/config/texts/resource.<lang>.json` shows the same table a layout's hover has, with the id's text in each of the app's languages and where each comes from, followed by the layouts that name it, or a line saying no layout does.

### Unused entries in the app's resource files

An entry nothing uses is faded, with a hint saying so. An entry is in use when a layout, the footer, an option list or the process names its id, when Altinn reads it itself, when it is the name of one of the app's pages, or when a component the app places builds it from the form data. Only ids the components package does not have are judged, since an app's text for a package id is a replacement the package reads.

The rules come from the package's `textUsageRules.json`, the same ones the Statistics dashboard's Resource usage page follows. It is published from `@arkitektum/altinn-studio-custom-components` 17.17.0, so an app on an older version gets no such hints until it updates. There is no quick fix, since an unused text may be waiting for a layout that is not written yet. In Visual Studio the hints show as grey dots, not faded.

### Light bulb in Visual Studio

The hints on app copies of package texts in the resource files now have the light bulb in Visual Studio too (Ctrl+.), as in VS Code and Rider: remove that entry, or every copy in the file. One undo puts them back.

### Warnings for unknown data model paths

A path in `dataModelBindings` that the data model does not have gets a warning, in every editor. The model is the same one the path completion reads: the layout set's data type, or the `dataType` of an object binding. An index such as `eiendom[0]` is ignored. Where the model's list of paths stops short, under a type that contains itself or past the depth limit, nothing is judged, and a layout whose model is not found is not checked. The warnings are turned off with the other diagnostics, by `altinnCustomComponents.diagnostics.enabled`.

### Update notifications

From this release on, each editor tells you when a newer release is out.

- **VS Code** checks GitHub once a day at startup and offers **Install**, **Release notes** or **Skip this version**. Install downloads the new `.vsix` and installs it, then offers to reload. **Altinn Custom Components: Check for Updates** in the command palette checks at once.
- **Visual Studio** updates through its own Extensions window once the release feed is added under Tools, Options, Environment, Extensions, **Additional Extension Galleries**, with the URL `https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/latest/download/altinn-studio-custom-components-visualstudio-gallery.xml`. It is added once and always points to the latest release.
- **Rider**: the language server checks once a day and shows a notification with **Open release** or **Skip this version**. The check is turned off with `{ "updateCheck": false }` in the server's initialization options in LSP4IJ.

### Download site

Downloads and install steps for each editor are on a GitHub Pages site, rebuilt after each release.

## 1.2.0

### Hover on resourceBindings keys

Hovering a key in `resourceBindings` shows the id the component uses when the layout does not set it, with its texts. A group of keys lists each key with its default. A key the component does not read is marked as having no effect, and a key set to its own default can be removed.

### Go to definition in Visual Studio and Rider

F12 on a text id in a layout opens its entries in the resource files the texts come from, as it already did in VS Code. In every editor the preview language's entry comes first. In Visual Studio the entry opens in Peek, from where it can be promoted to a tab.

### Hint on missing translations

An id with no text in one or more of the app's languages, in the app or in the package, gets a hint saying which languages it lacks.

### Hint on app copies of package texts

An id whose app text is the package's word for word gets a hint in the layout, since the app's copy can be removed and the shared package text used instead.

### Copies in the app's resource files

In `App/config/texts/resource.<lang>.json`, each entry whose text is the package's word for word in that language gets a hint. Quick fixes (Ctrl+. in VS Code, Alt+Enter in Rider) remove that entry or every copy in the file, commas included. An entry whose text differs from the package's is left alone. Visual Studio shows the hints without the quick fixes.

### Data model completion in dataModelBindings

Inside a binding's quotes, completion lists every path in the layout set's data model with its type. In an object binding's `dataType`, it lists the app's data types.

### Rename app-only text ids (F2)

Renames an id only the app has, in every layout of the app and in each of its resource files. An id the package has is refused, since renaming it would only rename the app's copy and the layouts would lose the package's text. Available in VS Code and Rider. Visual Studio does not offer rename.

### Settings

`altinnCustomComponents.diagnostics.enabled` now also turns off the new hints, in layouts and in resource files.

## 1.1.0

### Visual Studio and Rider

A language server gives Visual Studio and JetBrains Rider the same hover, completion, inline previews and warnings as VS Code, from the same code. Rider starts it through LSP4IJ, and the Visual Studio extension starts it itself. Both are attached to each release beside the VS Code extension.

## 1.0.0

The VS Code extension for text resources in layout files:

- Completion of text ids in `resourceBindings`, `textResourceBindings` and `["text", id]` expressions, led by each id's text.
- Hover on an id, with its text in each of the app's languages and where each comes from.
- Inline preview of the text after each id, in the language you choose.
- Go to definition from an id to its entry in the app's resource file, or in the package's.
- Warnings for ids in `resourceBindings` that neither the app nor the package has.
