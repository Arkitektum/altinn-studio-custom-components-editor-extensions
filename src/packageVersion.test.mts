import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { DIST_TAGS_URL, LATEST_VERSION_MAX_AGE_MS, LatestPackageVersion, fetchLatestPackageVersion, packageVersionHint } from "./packageVersion.ts";
import { parseJsonTree } from "./jsonTree.ts";

describe("fetchLatestPackageVersion", () => {
    it("asks npm's dist-tags for the package and answers its latest plain version", async () => {
        const asked: string[] = [];
        const answer = (body: unknown, status = 200) =>
            (async (url: string) => (asked.push(String(url)), new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;
        assert.equal(await fetchLatestPackageVersion(answer({ latest: "17.18.6", alpha: "17.19.0-alpha.1" })), "17.18.6");
        assert.deepEqual(asked, ["https://registry.npmjs.org/-/package/%40arkitektum%2Faltinn-studio-custom-components/dist-tags"]);
        assert.equal(DIST_TAGS_URL, asked[0]);
        assert.equal(await fetchLatestPackageVersion(answer({ latest: "18.0.0-alpha.1" })), undefined);
        assert.equal(await fetchLatestPackageVersion(answer({ alpha: "1.0.0" })), undefined);
        assert.equal(await fetchLatestPackageVersion(answer(null)), undefined);
        await assert.rejects(fetchLatestPackageVersion(answer({}, 503)), /npm answered 503/);
    });
});

describe("LatestPackageVersion", () => {
    it("fetches on first use, says when a version arrives, and fetches again only once it is a day old", async () => {
        let now = 1_000;
        const answers = ["17.18.6", "17.18.6", "17.19.0"];
        let fetches = 0;
        let changes = 0;
        const latest = new LatestPackageVersion(
            async () => answers[fetches++],
            () => changes++,
            () => now
        );
        assert.equal(latest.get(), undefined);
        assert.equal(latest.get(), undefined, "a second use while the first fetch runs does not fetch again");
        await latest.settled();
        assert.deepEqual([fetches, changes, latest.get()], [1, 1, "17.18.6"]);
        now += LATEST_VERSION_MAX_AGE_MS - 1;
        latest.get();
        assert.equal(fetches, 1);
        now += 1;
        latest.get();
        await latest.settled();
        assert.deepEqual([fetches, changes], [2, 1], "the same version again is no change");
        now += LATEST_VERSION_MAX_AGE_MS;
        latest.get();
        await latest.settled();
        assert.deepEqual([fetches, changes, latest.get()], [3, 2, "17.19.0"]);
    });

    it("waits a day after a first fetch that failed, and keeps what it knew when npm answers nothing usable", async () => {
        let now = 0;
        const answers: (string | Error | undefined)[] = [new Error("offline"), "17.18.6", undefined];
        let fetches = 0;
        let changes = 0;
        const latest = new LatestPackageVersion(
            async () => {
                const answer = answers[fetches++];
                if (answer instanceof Error) {
                    throw answer;
                }
                return answer;
            },
            () => changes++,
            () => now
        );
        latest.get();
        await latest.settled();
        assert.equal(latest.get(), undefined);
        assert.equal(fetches, 1);
        now += LATEST_VERSION_MAX_AGE_MS;
        latest.get();
        await latest.settled();
        now += LATEST_VERSION_MAX_AGE_MS;
        latest.get();
        await latest.settled();
        assert.deepEqual([fetches, changes, latest.get()], [3, 1, "17.18.6"]);
    });

    it("keeps what it knew after a failed fetch, and waits a day before trying again", async () => {
        let now = 0;
        let fetches = 0;
        const latest = new LatestPackageVersion(
            async () => {
                fetches++;
                if (fetches === 2) {
                    throw new Error("offline");
                }
                return "17.18.6";
            },
            () => undefined,
            () => now
        );
        latest.get();
        await latest.settled();
        now += LATEST_VERSION_MAX_AGE_MS;
        latest.get();
        await latest.settled();
        assert.equal(latest.get(), "17.18.6");
        assert.equal(fetches, 2);
    });
});

describe("packageVersionHint", () => {
    const packageJson = (section: string, version: string) =>
        parseJsonTree(
            JSON.stringify({ name: "app", [section]: { other: "1.0.0", "@arkitektum/altinn-studio-custom-components": version } }, null, 4)
        );

    it("hints on the version string when the installed version is behind the latest", () => {
        const text = JSON.stringify({ dependencies: { "@arkitektum/altinn-studio-custom-components": "^17.0.0" } });
        const hint = packageVersionHint(parseJsonTree(text), "17.15.0", "17.18.6");
        assert.deepEqual([hint?.current, hint?.latest], ["17.15.0", "17.18.6"]);
        assert.equal(text.slice(hint!.node.offset, hint!.node.offset + hint!.node.length), '"^17.0.0"');
        assert.equal(packageVersionHint(parseJsonTree(text), "17.18.6", "17.18.6"), undefined);
        assert.equal(packageVersionHint(parseJsonTree(text), "17.19.0-alpha.1", "17.18.6"), undefined);
    });

    it("uses the written version when nothing is installed, plain or with ^ or ~, in either section", () => {
        assert.equal(packageVersionHint(packageJson("dependencies", "17.15.0"), undefined, "17.18.6")?.current, "17.15.0");
        assert.equal(packageVersionHint(packageJson("devDependencies", "^17.15.0"), undefined, "17.18.6")?.current, "17.15.0");
        assert.equal(packageVersionHint(packageJson("dependencies", "~17.15.0"), undefined, "17.18.6")?.current, "17.15.0");
        assert.equal(packageVersionHint(packageJson("dependencies", "17.18.6"), undefined, "17.18.6"), undefined);
        assert.equal(packageVersionHint(packageJson("dependencies", ">=17.0.0"), undefined, "17.18.6"), undefined);
        assert.equal(packageVersionHint(packageJson("dependencies", "latest"), undefined, "17.18.6"), undefined);
    });

    it("says nothing without a latest version, without the package or for a file that is not an object", () => {
        assert.equal(packageVersionHint(packageJson("dependencies", "17.15.0"), undefined, undefined), undefined);
        assert.equal(packageVersionHint(parseJsonTree(JSON.stringify({ dependencies: { other: "1.0.0" } })), undefined, "17.18.6"), undefined);
        assert.equal(
            packageVersionHint(
                parseJsonTree(JSON.stringify({ dependencies: { "@arkitektum/altinn-studio-custom-components": 17 } })),
                undefined,
                "17.18.6"
            ),
            undefined
        );
        assert.equal(packageVersionHint(parseJsonTree("[]"), undefined, "17.18.6"), undefined);
        assert.equal(packageVersionHint(undefined, undefined, "17.18.6"), undefined);
    });
});
