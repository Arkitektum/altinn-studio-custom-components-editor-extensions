# Changelog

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
