/** The latest release, which leaves out drafts and pre-releases. Public, so no token is needed (60 requests an hour per address). */
export const LATEST_RELEASE_URL = "https://api.github.com/repos/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/latest";

/** How long after one check the next one at startup waits. */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export const LAST_CHECK_KEY = "updateCheck.lastCheck";
export const SKIPPED_VERSION_KEY = "updateCheck.skippedVersion";

export const INSTALL = "Install";
export const RELEASE_NOTES = "Release notes";
export const OPEN_RELEASE = "Open release";
export const SKIP = "Skip this version";

export interface Release {
    version: string;
    /** The release's page on GitHub. */
    pageUrl: string;
    /** The file attached to it for this editor: the VS Code extension, or the language server for Rider. */
    assetUrl: string;
}

/** What the check needs from the editor, so it can run without one. */
export interface UpdateHost {
    now(): number;
    getState(key: string): unknown;
    setState(key: string, value: unknown): Thenable<void> | Promise<void>;
    latestRelease(): Promise<Release | undefined>;
    /** Shows a message with buttons and resolves to the one chosen, or undefined when it is closed. */
    ask(message: string, ...actions: string[]): Thenable<string | undefined> | Promise<string | undefined>;
    /** Downloads and installs the release. Without it, as for the language server, the release page is offered instead. */
    install?(release: Release): Promise<void>;
    open(url: string): void;
}

export function vsixAssetName(version: string): string {
    return `altinn-studio-custom-components-vscode-${version}.vsix`;
}

export function languageServerAssetName(version: string): string {
    return `altinn-studio-custom-components-language-server-${version}.zip`;
}

/** `1.2.3` or `v1.2.3` as numbers. Anything else, a pre-release such as `1.3.0-alpha.1` included, is undefined. */
export function parseVersion(text: string): [number, number, number] | undefined {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

export function isNewer(candidate: string, current: string): boolean {
    const a = parseVersion(candidate);
    const b = parseVersion(current);
    if (!a || !b) {
        return false;
    }
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i]! > b[i]!;
        }
    }
    return false;
}

/** The parts of a GitHub release response used here, or undefined when it is not a finished release with the named file attached. */
export function readRelease(json: unknown, assetName: (version: string) => string = vsixAssetName): Release | undefined {
    if (typeof json !== "object" || json === null) {
        return undefined;
    }
    const release = json as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
    if (release.draft === true || release.prerelease === true || typeof release.tag_name !== "string" || typeof release.html_url !== "string") {
        return undefined;
    }
    const version = parseVersion(release.tag_name)?.join(".");
    if (!version || !Array.isArray(release.assets)) {
        return undefined;
    }
    const asset = (release.assets as { name?: unknown; browser_download_url?: unknown }[]).find(
        (candidate) => candidate.name === assetName(version) && typeof candidate.browser_download_url === "string"
    );
    return asset ? { version, pageUrl: release.html_url, assetUrl: asset.browser_download_url as string } : undefined;
}

export async function fetchLatestRelease(
    assetName: (version: string) => string = vsixAssetName,
    fetchImpl: typeof fetch = fetch
): Promise<Release | undefined> {
    const response = await fetchImpl(LATEST_RELEASE_URL, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "altinn-studio-custom-components-vscode" },
        signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
        throw new Error(`GitHub answered ${response.status}`);
    }
    return readRelease(await response.json(), assetName);
}

/**
 * Offers the latest release when it is newer than the running version. At startup (`manual` false) it checks at most
 * once a day, says nothing unless there is an update, and leaves out a version the user chose to skip. From the
 * command it always checks and says what it found.
 */
export async function checkForUpdate(host: UpdateHost, currentVersion: string, manual: boolean): Promise<void> {
    const lastCheck = host.getState(LAST_CHECK_KEY);
    if (!manual && typeof lastCheck === "number" && host.now() - lastCheck < CHECK_INTERVAL_MS) {
        return;
    }
    // Set before asking, so a check that fails also waits a day.
    await host.setState(LAST_CHECK_KEY, host.now());

    let release: Release | undefined;
    try {
        release = await host.latestRelease();
    } catch (error) {
        if (manual) {
            await host.ask(`Could not check for updates to Altinn Custom Components: ${error instanceof Error ? error.message : String(error)}`);
        }
        return;
    }
    if (!release || !isNewer(release.version, currentVersion)) {
        if (manual) {
            await host.ask(`Altinn Custom Components ${currentVersion} is the latest version.`);
        }
        return;
    }
    if (!manual && host.getState(SKIPPED_VERSION_KEY) === release.version) {
        return;
    }

    const actions = host.install ? [INSTALL, RELEASE_NOTES] : [OPEN_RELEASE];
    const choice = await host.ask(
        `Altinn Custom Components ${release.version} is available. You have ${currentVersion}.`,
        ...actions,
        ...(manual ? [] : [SKIP])
    );
    if (choice === INSTALL && host.install) {
        await host.install(release);
    } else if (choice === RELEASE_NOTES || choice === OPEN_RELEASE) {
        host.open(release.pageUrl);
    } else if (choice === SKIP) {
        await host.setState(SKIPPED_VERSION_KEY, release.version);
    }
}
