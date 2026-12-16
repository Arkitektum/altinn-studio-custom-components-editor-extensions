# `site`

The GitHub Pages site: what the extensions do, a download button for each editor, and how to install it in VS Code, Visual Studio and Rider. It is built by [`../scripts/buildSite.mts`](../scripts/buildSite.mts), which fills in the latest release's version and download links, and deployed by the "Pages" workflow after each release.

## Contents

| Path         | What it holds                                                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.html` | The page, with `{{version}}`, the download links and the gallery address as placeholders. A placeholder without a value fails the build                 |
| `style.css`  | The page's styles                                                                                                                                       |
| `tabs.js`    | The editor tabs (arrow keys move between them, and `#vscode`, `#visualstudio` or `#rider` in the address opens one) and the copy button for the gallery |

Without JavaScript every editor's instructions show, one after the other.

## Trying it

```bash
node scripts/buildSite.mts /tmp/site
```

builds it for the highest release tag into `/tmp/site`, to open in a browser. Give a version after the folder to build it for that one.
