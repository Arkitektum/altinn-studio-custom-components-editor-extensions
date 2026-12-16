# `scripts`

Scripts run from `package.json` or the release workflow, not part of the extension.

## Contents

| Path                        | What it holds                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildSite.mts`             | Builds the GitHub Pages site from `../site`, with the latest release's version and download links filled in                                                                                       |
| `buildSite.test.mts`        | Checks the links against the release workflow's file names, that every placeholder is filled, and the Pages workflow                                                                              |
| `packageVsix.mts`           | `yarn package`: writes the built extension as `<name>-<version>.vsix` with its manifest, without Microsoft's packaging tool                                                                       |
| `packageVsix.test.mts`      | Reads the written zip back entry by entry, checks the manifest and content types, and packages a small repository end to end                                                                      |
| `releaseNotes.mts`          | The release workflow's release text: the version's section of `../CHANGELOG.md`, then the installation steps naming that version's files. Fails when the changelog has no section for the version |
| `releaseNotes.test.mts`     | Checks the section is cut at the next version and the whole version is matched, the file names, and that the repository's own changelog has a section for `package.json`'s version                |
| `visualStudioFeed.mts`      | The release workflow's Atom feed for Visual Studio's Additional Extension Galleries, naming the release's Visual Studio extension, so Visual Studio offers it as an update                        |
| `visualStudioFeed.test.mts` | Checks the feed's id, version and addresses against the manifest, `package.json` and the release workflow, and runs the script                                                                    |

Why the package is written here rather than by `@vscode/vsce` is in the [root README](../README.md#why-the-package-is-written-here).
