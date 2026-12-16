# `rider`

JetBrains Rider support, a proof of concept. Rider runs the language server (`../src/server.ts`, built to `../out/server.js`) through LSP4IJ, Red Hat's free plugin for language servers, so there is no Rider plugin of our own yet. In Altinn app layouts the server offers completion of text ids, each row leading with the id's text, a hover with what an id says in each of the app's languages, the id's text after it as an inlay hint (the inline preview), and a warning on an id in `resourceBindings` that neither the app nor the package has. The point is to find out whether Rider gives our server layout files at all, next to its own JSON support.

## Contents

| Path                                     | What it holds                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `altinn-custom-components/template.json` | The LSP4IJ template: runs `node server.js --stdio` for JSON files, in the working directory you give it |

LSP4IJ can only match files by type or name, not by path, so the server gets every JSON file and answers nothing outside `App/ui/**/layouts`.

## Setting it up

Needs Rider 2025.3 or later, Node.js on `PATH`, and LSP4IJ 0.30.3 or later.

1. In Rider, open Settings, Plugins, Marketplace, search for **LSP4IJ** and install it. Restart Rider if asked.
2. Download `altinn-studio-custom-components-language-server-<version>.zip` from the latest release on GitHub, and unzip it somewhere it can stay, such as your home folder. It unzips to a `language-server` folder. To test a build that is not released yet, download `language-server` from a run of the "CI" workflow under the repository's Actions tab instead.
3. Open Settings, Languages & Frameworks, Language Servers (LSP4IJ), and add a language server (the **+** button). Choose **Import template...** and pick the `lsp4ij-template` folder from the download.
4. On the Server tab, set **Working directory** to the unzipped `language-server` folder, the one with `server.js` in it. Leave the command as it is (`node server.js --stdio`): it finds `server.js` there. Choose OK.

## Updates

Rider does not update a language server it runs from a folder, so the server looks for a newer release itself. Once a day, 10 seconds after Rider starts it, it asks GitHub for the latest release. If it is newer, a notification offers **Open release**, which opens the release page in the browser, or **Skip this version**. To update, download the new zip from that page and unzip it over the old `language-server` folder, then restart the server from the Language Servers tool window or restart Rider. The template and the working directory stay as they are.

The time of the last check and a skipped version are kept in `update-check.json` in the `language-server` folder. The server knows its version from the `package.json` beside `server.js`. To turn the check off, add `{ "updateCheck": false }` to the server's initialization options in LSP4IJ. Visual Studio, which runs the same server, gets updates from its gallery instead (see [`../visualstudio/README.md`](../visualstudio/README.md#updates)).

## Test sheet

For a teammate with Rider. Please report the answers to each numbered question.

1. Did the template import? Which Rider version is it (Help, About), and which LSP4IJ version?
2. Open a clone of an Altinn app, and a layout file such as `App/ui/form/layouts/DisplayLayout.json`.
3. Hover a text id in `resourceBindings`, such as `"resource.title"`. Does a hover appear with a table of languages, texts and sources? Take a screenshot.
4. Does the table show as a table, or as text with `|` characters? Is `<br>` shown as text anywhere?
5. Hover a key in `resourceBindings`, such as `title`, rather than its id. Does a hover show the key and its component, the component's default id, and a table of the default's texts? If the key is set to that same id, does it say the line can be removed?
6. Ctrl+click a text id, or put the caret in it and press Ctrl+B. Does Rider open `resource.nb.json` at the id's entry? If the app has the text in more than one language, does a list let you choose the file?
7. Put the caret in an id only the app has (one that is in `App/config/texts` but not in the package) and press Shift+F6. Type a new id such as `my.renamed.id` and confirm. Is it renamed in every layout and in each `resource.<lang>.json`? Then try Shift+F6 on an id from the package: does Rider say it cannot be renamed, and why? Undo the rename afterwards.
8. Do Rider's own JSON hovers and completions still work as before in the same file?
9. Hover an id that does not exist, such as one you make up. Does a hover say it is not in the app's texts or the components package?
10. Inside the quotes of a text id in `resourceBindings`, delete the id and type a few letters of a text you know, such as `tittel`. Does a list appear with texts, and the ids beside them? Does choosing a row put the id between the quotes? Take a screenshot.
11. In `dataModelBindings`, put the caret inside a binding's quotes and press Ctrl+Space. Does a list of the data model's paths appear, with each path's type beside it? Does choosing one put it between the quotes?
12. Is there an inlay hint after each known id, showing its Bokmål text? Change an id in `resourceBindings` to one that does not exist: does it get a warning, saying it is not in the app's texts or the components package?
13. Add an empty `resource.nn.json` to `App/config/texts` (`{ "language": "nn", "resources": [] }`), if the app has none. Does an id with only a Bokmål text in the app get a faint hint, saying it has no Nynorsk text? Ids from the package should get none. Remove the file again afterwards.
14. Copy a package text into the app: add an entry to `App/config/texts/resource.nb.json` with the same id and exactly the same text as the package has. Does that id get a faint hint in the layout, saying the app's copy can be removed? Remove the entry again afterwards.
15. Add two such entries to `resource.nb.json` and look at the file itself. Does each entry's id get a faint hint, saying the package has the same Bokmål text? With the caret on one, press Alt+Enter: are there two quick fixes, one removing that entry and one removing all 2 copies? Does each leave the file valid, commas included?
16. Open an ordinary JSON file outside `App/ui/**/layouts`, such as `appsettings.json`, and hover a string. Nothing from this server should appear.
17. If nothing appears: run `node --version` in a terminal, and open the Language Servers tool window (View, Tool Windows). Is the Altinn Custom Components server listed, and is it running or stopped with an error? Copy what its log says.
