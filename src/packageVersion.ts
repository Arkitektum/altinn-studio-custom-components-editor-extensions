import type { JsonNode, JsonString } from "./jsonTree.ts";
import { isNewer, parseVersion } from "./updateCheck.ts";

/**
 * A hint in an app's `App/package.json` when its components package is behind the latest release on npm. Several of
 * this extension's hints read files only newer versions of the package publish, and the package's own fixes reach an
 * app only when it updates.
 *
 * The latest version is fetched once a day at most, from npm's dist-tags, which is a few bytes and needs no token.
 */

export const PACKAGE_NAME = "@arkitektum/altinn-studio-custom-components";
export const DIST_TAGS_URL = `https://registry.npmjs.org/-/package/${PACKAGE_NAME.replace("/", "%2F")}/dist-tags`;
/** How long a fetched latest version is used before it is fetched again, and how long a failed fetch waits. */
export const LATEST_VERSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The `latest` dist-tag on npm, or undefined when npm's answer has none that is a plain version. */
export async function fetchLatestPackageVersion(fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
    const response = await fetchImpl(DIST_TAGS_URL, {
        headers: { Accept: "application/json", "User-Agent": "altinn-studio-custom-components-vscode" },
        signal: AbortSignal.timeout(10_000)
    });
    if (!response.ok) {
        throw new Error(`npm answered ${response.status}`);
    }
    const tags = (await response.json()) as { latest?: unknown } | null;
    return typeof tags?.latest === "string" && parseVersion(tags.latest) ? tags.latest : undefined;
}

/**
 * The latest version, fetched on first use and again once it is a day old. Until an answer arrives, and after a fetch
 * that failed, it is undefined; `changed` is called when a fetch brings a version, so the caller can redraw.
 */
export class LatestPackageVersion {
    private version: string | undefined;
    private fetchedAt: number | undefined;
    private pending: Promise<void> | undefined;

    private readonly fetchLatest: () => Promise<string | undefined>;
    private readonly changed: () => void;
    private readonly now: () => number;

    constructor(fetchLatest: () => Promise<string | undefined>, changed: () => void, now: () => number = () => Date.now()) {
        this.fetchLatest = fetchLatest;
        this.changed = changed;
        this.now = now;
    }

    /** The latest version known now. A missing or day-old one is fetched in the background. */
    get(): string | undefined {
        if (this.fetchedAt === undefined || this.now() - this.fetchedAt >= LATEST_VERSION_MAX_AGE_MS) {
            // Set before fetching, so a use while it runs does not fetch again, and a failed fetch waits a day rather than
            // trying on every keystroke.
            this.fetchedAt = this.now();
            this.pending = this.fetchLatest()
                .then(
                    (version) => {
                        if (version !== undefined && version !== this.version) {
                            this.version = version;
                            this.changed();
                        }
                    },
                    () => undefined
                )
                .finally(() => {
                    this.pending = undefined;
                });
        }
        return this.version;
    }

    /** Settles when a fetch in progress has, for tests. */
    settled(): Promise<void> {
        return this.pending ?? Promise.resolve();
    }
}

export interface PackageVersionHint {
    node: JsonString;
    current: string;
    latest: string;
}

/**
 * The hint for an app's package.json: on the components package's version in `dependencies` or `devDependencies`,
 * when `latest` is newer than the version the app runs. That is the installed version when one is found, else the
 * version written in package.json (`17.15.0`, `^17.15.0` or `~17.15.0`). A pre-release, or a range of another shape,
 * is not judged.
 */
export function packageVersionHint(
    root: JsonNode | undefined,
    installed: string | undefined,
    latest: string | undefined
): PackageVersionHint | undefined {
    if (root?.type !== "object" || latest === undefined) {
        return undefined;
    }
    for (const section of ["dependencies", "devDependencies"]) {
        const dependencies = root.properties.find((property) => property.key.value === section)?.value;
        const node =
            dependencies?.type === "object" ? dependencies.properties.find((property) => property.key.value === PACKAGE_NAME)?.value : undefined;
        if (node?.type !== "string") {
            continue;
        }
        const current = installed ?? node.value.replace(/^[\^~]/, "");
        return isNewer(latest, current) ? { node, current, latest } : undefined;
    }
    return undefined;
}
