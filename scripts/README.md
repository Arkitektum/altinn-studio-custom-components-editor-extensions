# `scripts`

Scripts run from `package.json`, not part of the extension.

## Contents

| Path                   | What it holds                                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `packageVsix.mts`      | `yarn package`: writes the built extension as `<name>-<version>.vsix` with its manifest, without Microsoft's packaging tool  |
| `packageVsix.test.mts` | Reads the written zip back entry by entry, checks the manifest and content types, and packages a small repository end to end |

Why the package is written here rather than by `@vscode/vsce` is in the [root README](../README.md#why-the-package-is-written-here).
