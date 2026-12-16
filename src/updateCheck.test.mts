import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
    CHECK_INTERVAL_MS,
    INSTALL,
    LAST_CHECK_KEY,
    LATEST_RELEASE_URL,
    OPEN_RELEASE,
    RELEASE_NOTES,
    SKIP,
    SKIPPED_VERSION_KEY,
    checkForUpdate,
    fetchLatestRelease,
    isNewer,
    languageServerAssetName,
    parseVersion,
    readRelease
} from "./updateCheck.ts";
import type { Release, UpdateHost } from "./updateCheck.ts";

const PAGE = "https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/tag/v1.3.0";
const DOWNLOAD = "https://github.com/Arkitektum/altinn-studio-custom-components-editor-extensions/releases/download/v1.3.0/";

function releaseJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        tag_name: "v1.3.0",
        html_url: PAGE,
        draft: false,
        prerelease: false,
        assets: [
            { name: "altinn-studio-custom-components-visualstudio-1.3.0.vsix", browser_download_url: `${DOWNLOAD}vs.vsix` },
            { name: "altinn-studio-custom-components-vscode-1.3.0.vsix", browser_download_url: `${DOWNLOAD}vscode.vsix` },
            { name: "altinn-studio-custom-components-language-server-1.3.0.zip", browser_download_url: `${DOWNLOAD}server.zip` }
        ],
        ...overrides
    };
}

const RELEASE: Release = { version: "1.3.0", pageUrl: PAGE, assetUrl: `${DOWNLOAD}vscode.vsix` };

/** A host that records what the check did, answering each message with `answer`. */
function host(options: { release?: Release | Error; answer?: string; state?: Record<string, unknown>; now?: number } = {}) {
    const state = new Map(Object.entries(options.state ?? {}));
    const calls = { fetched: 0, asked: [] as { message: string; actions: string[] }[], installed: [] as Release[], opened: [] as string[] };
    const fake: UpdateHost = {
        now: () => options.now ?? 1_000_000_000_000,
        getState: (key) => state.get(key),
        setState: async (key, value) => void state.set(key, value),
        latestRelease: async () => {
            calls.fetched++;
            if (options.release instanceof Error) {
                throw options.release;
            }
            return "release" in options ? options.release : RELEASE;
        },
        ask: async (message, ...actions) => (calls.asked.push({ message, actions }), options.answer),
        install: async (release) => void calls.installed.push(release),
        open: (url) => void calls.opened.push(url)
    };
    return { fake, state, calls };
}

describe("parseVersion and isNewer", () => {
    it("reads plain versions with or without a v", () => {
        assert.deepEqual(parseVersion("v1.2.3"), [1, 2, 3]);
        assert.deepEqual(parseVersion("10.0.12"), [10, 0, 12]);
        assert.equal(parseVersion("1.3.0-alpha.1"), undefined);
        assert.equal(parseVersion("1.3"), undefined);
    });

    it("compares each part as a number", () => {
        assert.equal(isNewer("1.10.0", "1.9.0"), true);
        assert.equal(isNewer("2.0.0", "1.99.99"), true);
        assert.equal(isNewer("1.2.1", "1.2.0"), true);
        assert.equal(isNewer("1.2.0", "1.2.0"), false);
        assert.equal(isNewer("1.9.0", "1.10.0"), false);
        assert.equal(isNewer("1.3.0-alpha.1", "1.2.0"), false);
    });
});

describe("readRelease", () => {
    it("takes the version, the page and the VS Code extension, not the Visual Studio one", () => {
        assert.deepEqual(readRelease(releaseJson()), RELEASE);
    });

    it("takes the language server instead when asked for it", () => {
        assert.deepEqual(readRelease(releaseJson(), languageServerAssetName), { ...RELEASE, assetUrl: `${DOWNLOAD}server.zip` });
    });

    it("leaves out drafts, pre-releases and releases without the VS Code extension", () => {
        assert.equal(readRelease(releaseJson({ draft: true })), undefined);
        assert.equal(readRelease(releaseJson({ prerelease: true })), undefined);
        assert.equal(readRelease(releaseJson({ tag_name: "v1.3.0-alpha.1" })), undefined);
        assert.equal(readRelease(releaseJson({ assets: [] })), undefined);
        assert.equal(readRelease({ message: "Not Found" }), undefined);
        assert.equal(readRelease(null), undefined);
    });
});

describe("fetchLatestRelease", () => {
    it("asks GitHub for the latest release and reads it", async () => {
        const requests: { url: string; headers: unknown }[] = [];
        const fetchImpl = (async (url: string, init: RequestInit) => {
            requests.push({ url, headers: init.headers });
            return new Response(JSON.stringify(releaseJson()), { status: 200 });
        }) as unknown as typeof fetch;
        assert.deepEqual(await fetchLatestRelease(undefined, fetchImpl), RELEASE);
        assert.equal(requests[0]?.url, LATEST_RELEASE_URL);
        assert.equal((requests[0]?.headers as Record<string, string>).Accept, "application/vnd.github+json");
    });

    it("fails on an error answer", async () => {
        const fetchImpl = (async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
        await assert.rejects(fetchLatestRelease(undefined, fetchImpl), /403/);
    });
});

describe("checkForUpdate at startup", () => {
    it("offers a newer release with install, release notes and skip", async () => {
        const { fake, state, calls } = host();
        await checkForUpdate(fake, "1.2.0", false);
        assert.deepEqual(calls.asked, [
            { message: "Altinn Custom Components 1.3.0 is available. You have 1.2.0.", actions: [INSTALL, RELEASE_NOTES, SKIP] }
        ]);
        assert.equal(state.get(LAST_CHECK_KEY), fake.now());
    });

    it("does not check again within a day, and does after one", async () => {
        const now = 1_000_000_000_000;
        const recent = host({ now, state: { [LAST_CHECK_KEY]: now - CHECK_INTERVAL_MS + 1 } });
        await checkForUpdate(recent.fake, "1.2.0", false);
        assert.equal(recent.calls.fetched, 0);

        const due = host({ now, state: { [LAST_CHECK_KEY]: now - CHECK_INTERVAL_MS } });
        await checkForUpdate(due.fake, "1.2.0", false);
        assert.equal(due.calls.fetched, 1);
    });

    it("says nothing when it is up to date, when there is no release or when the check fails", async () => {
        for (const options of [{}, { release: undefined }, { release: new Error("offline") }]) {
            const { fake, state, calls } = host(options);
            await checkForUpdate(fake, "1.3.0", false);
            assert.deepEqual(calls.asked, []);
            assert.equal(state.get(LAST_CHECK_KEY), fake.now(), "a failed check also waits a day");
        }
    });

    it("installs, opens the release notes or remembers the skipped version, as chosen", async () => {
        const install = host({ answer: INSTALL });
        await checkForUpdate(install.fake, "1.2.0", false);
        assert.deepEqual(install.calls.installed, [RELEASE]);

        const notes = host({ answer: RELEASE_NOTES });
        await checkForUpdate(notes.fake, "1.2.0", false);
        assert.deepEqual(notes.calls.opened, [PAGE]);
        assert.deepEqual(notes.calls.installed, []);

        const skip = host({ answer: SKIP });
        await checkForUpdate(skip.fake, "1.2.0", false);
        assert.equal(skip.state.get(SKIPPED_VERSION_KEY), "1.3.0");

        const closed = host({ answer: undefined });
        await checkForUpdate(closed.fake, "1.2.0", false);
        assert.deepEqual([closed.calls.installed, closed.calls.opened, closed.state.get(SKIPPED_VERSION_KEY)], [[], [], undefined]);
    });

    it("does not offer a skipped version again, but does offer a newer one", async () => {
        const skipped = host({ state: { [SKIPPED_VERSION_KEY]: "1.3.0" } });
        await checkForUpdate(skipped.fake, "1.2.0", false);
        assert.deepEqual(skipped.calls.asked, []);

        const newer = host({ state: { [SKIPPED_VERSION_KEY]: "1.2.5" } });
        await checkForUpdate(newer.fake, "1.2.0", false);
        assert.equal(newer.calls.asked.length, 1);
    });
});

describe("checkForUpdate without an install", () => {
    it("offers the release page and skip, and opens the page", async () => {
        const { fake, calls } = host({ answer: OPEN_RELEASE });
        delete fake.install;
        await checkForUpdate(fake, "1.2.0", false);
        assert.deepEqual(calls.asked[0]?.actions, [OPEN_RELEASE, SKIP]);
        assert.deepEqual(calls.opened, [PAGE]);
    });
});

describe("checkForUpdate from the command", () => {
    it("checks within a day, offers a skipped version, and has no skip button", async () => {
        const now = 1_000_000_000_000;
        const { fake, calls } = host({ now, state: { [LAST_CHECK_KEY]: now, [SKIPPED_VERSION_KEY]: "1.3.0" } });
        await checkForUpdate(fake, "1.2.0", true);
        assert.deepEqual(calls.asked[0]?.actions, [INSTALL, RELEASE_NOTES]);
    });

    it("says when it is up to date or could not check", async () => {
        const upToDate = host();
        await checkForUpdate(upToDate.fake, "1.3.0", true);
        assert.deepEqual(upToDate.calls.asked, [{ message: "Altinn Custom Components 1.3.0 is the latest version.", actions: [] }]);

        const failed = host({ release: new Error("GitHub answered 403") });
        await checkForUpdate(failed.fake, "1.2.0", true);
        assert.match(failed.calls.asked[0]?.message ?? "", /Could not check for updates.*GitHub answered 403/);
    });
});
