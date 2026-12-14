# `src`

The extension's source. [`extension.ts`](extension.ts) is the entry point VS Code loads, compiled by `yarn build` into `out/` as CommonJS. Everything it builds on is plain TypeScript without the VS Code API, so Node's test runner can run it directly. What the extension does is in the [root README](../README.md).

## Contents

| Path                | What it holds                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `extension.ts`      | `activate`: registers completion, hover, inline preview, go to definition and warnings for layout files, and redraws them when texts change                                                                              |
| `jsonTree.ts`       | A JSON reader that keeps every value's position and reads a half-typed document up to its first error                                                                                                                    |
| `textReferences.ts` | Which strings in a layout are text ids: in `resourceBindings`, in `textResourceBindings` (and the results of an `if` there), in `["text", id]`                                                                           |
| `appTexts.ts`       | Merges the app's texts with the package's, the app's value winning, and finds an id's entry in a resource file                                                                                                           |
| `textStore.ts`      | Finds an app's `App` folder and the package's resource files, reads them (open documents first) and reads them again only when they change                                                                               |
| `jsonRpc.ts`        | Reads and writes the `Content-Length` framed JSON-RPC messages a language server speaks over standard input and output                                                                                                   |
| `languageServer.ts` | The language server for Visual Studio and Rider: keeps the editor's open documents and answers hover and completion on text ids in layout files, and `altinn/textInfo` (a hover's texts as plain rows) for Visual Studio |
| `server.ts`         | Starts the language server on standard input and output, logging to standard error only                                                                                                                                  |
| `presentation.ts`   | The words and Markdown shown: hovers (also as plain rows), completion rows, the shortened inline preview, sources and the warning                                                                                        |
| `vscode.fake.ts`    | A stand-in for the parts of the VS Code API the extension uses, for `extension.test.mts`. Left out of the build                                                                                                          |

Tests run with `yarn test` (Node's test runner on `*.test.mts`), one beside each file. `extension.test.mts` activates the extension against `vscode.fake.ts` and a temporary app folder and calls each provider the way the editor would. `server.test.mts` starts `server.ts` as its own process and talks to it the way an editor does. `relatedRepositories.test.mts` checks this repository's row in the related repositories table in the root README against `package.json`.
