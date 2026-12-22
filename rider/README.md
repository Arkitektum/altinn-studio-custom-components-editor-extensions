# `rider`

JetBrains Rider support. Rider runs the language server (`../src/server.ts`, built to `../out/server.js`) through LSP4IJ, Red Hat's free plugin for language servers, so there is no Rider plugin of our own. In Altinn app layouts the server offers completion of text ids, each row leading with the id's text, and of `dataModelBindings` paths, a hover with what an id says in each of the app's languages, a hover on `resourceBindings` keys with the component's default, the id's text after it as an inlay hint (the inline preview), go to definition (Ctrl+B) into the app's resource files, find usages (Alt+F7) of an id across the app's layouts, also from an entry in the app's resource files, rename (Shift+F6) of ids only the app has, warnings on an id in `resourceBindings` that neither the app nor the package has and on a `dataModelBindings` path the data model does not have, and hints on missing translations, on app texts that copy the package's and on app texts the package has under another id. In the app's resource files, hovering an entry's id shows its texts and the layouts that name it, and entries that copy the package's text get a hint and quick fixes (Alt+Enter) that remove them. Entries nothing uses, and entries close to a package text, get a hint there too.

## Contents

| Path                                     | What it holds                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `altinn-custom-components/template.json` | The LSP4IJ template: runs `node server.js --stdio` for JSON files, in the working directory you give it |

LSP4IJ can only match files by type or name, not by path, so the server gets every JSON file and answers nothing for a file that is not a layout (`App/ui/**/layouts`), one of the app's own resource files (`App/config/texts`) or the app's `App/package.json`.

## Installing

Needs Rider 2025.3 or later, Node.js on `PATH`, and LSP4IJ 0.30.3 or later.

1. In Rider, open Settings, Plugins, Marketplace, search for **LSP4IJ** and install it. Restart Rider if asked.
2. Download `altinn-studio-custom-components-language-server-<version>.zip` from the latest release on GitHub, and unzip it somewhere it can stay, such as your home folder. It unzips to a `language-server` folder.
3. Open Settings, Languages & Frameworks, Language Servers (LSP4IJ), and add a language server (the **+** button). Choose **Import template...** and pick the `lsp4ij-template` folder from the download.
4. On the Server tab, set **Working directory** to the unzipped `language-server` folder, the one with `server.js` in it. Leave the command as it is (`node server.js --stdio`): it finds `server.js` there. Choose OK.

## Updates

Rider does not update a language server it runs from a folder, so the server looks for a newer release itself. Once a day, 10 seconds after Rider starts it, it asks GitHub for the latest release. If it is newer, a notification offers **Open release**, which opens the release page in the browser, or **Skip this version**. To update, download the new zip from that page and unzip it over the old `language-server` folder, then restart the server from the Language Servers tool window or restart Rider. The template and the working directory stay as they are.

The time of the last check and a skipped version are kept in `update-check.json` in the `language-server` folder. The server knows its version from the `package.json` beside `server.js`. To turn the check off, add `{ "updateCheck": false }` to the server's initialization options in LSP4IJ. Visual Studio, which runs the same server, gets updates from its gallery instead (see [`../visualstudio/README.md`](../visualstudio/README.md#updates)).

## Outdated components package

In an app's `App/package.json` the server hints when the app's `@arkitektum/altinn-studio-custom-components` is behind the latest version on npm. It asks npmjs.org once a day at most, and only once a package.json is open. To turn it off, add `{ "packageVersionCheck": false }` to the server's initialization options in LSP4IJ.

## Troubleshooting

If nothing appears in a layout:

1. Run `node --version` in a terminal. If it prints no version, install Node.js: the server needs it on `PATH`.
2. Open the Language Servers tool window (View, Tool Windows). Is the Altinn Custom Components server listed, and is it running or stopped with an error? Its log says what it did with each file it was given.
3. Check that the working directory on the server's Server tab is the `language-server` folder with `server.js` in it.
