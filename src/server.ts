/**
 * Starts the language server on standard input and output: `node server.js --stdio`. Visual Studio and Rider start it
 * this way. Anything written to standard output that is not a message would break the protocol, so the log goes to
 * standard error, which editors show in their language server output.
 */
import { dirname, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";

import { MessageReader, encodeMessage } from "./jsonRpc.ts";
import { fetchLatestRelease, languageServerAssetName } from "./updateCheck.ts";
import type { JsonRpcMessage } from "./jsonRpc.ts";
import { LayoutLanguageServer } from "./languageServer.ts";
import type { ServerUpdateCheck } from "./languageServer.ts";
import { fetchLatestPackageVersion } from "./packageVersion.ts";

const log = (line: string): void => {
    process.stderr.write(`[altinn-custom-components] ${line}\n`);
};

/**
 * The server's own version, from the package.json beside server.js (the released zip has one) or one folder up (`out/`
 * in a clone). Without one there is no update check.
 */
function updateCheck(): ServerUpdateCheck | undefined {
    const folder = dirname(process.argv[1] ?? "");
    const packageJson = [join(folder, "package.json"), join(folder, "..", "package.json")].find((path) => existsSync(path));
    if (!packageJson) {
        return undefined;
    }
    const { version } = JSON.parse(readFileSync(packageJson, "utf8")) as { version?: unknown };
    return typeof version === "string"
        ? {
              currentVersion: version,
              statePath: join(folder, "update-check.json"),
              latestRelease: () => fetchLatestRelease(languageServerAssetName),
              delayMs: 10_000
          }
        : undefined;
}

const send = (message: JsonRpcMessage): void => {
    process.stdout.write(encodeMessage(message));
};
const server = new LayoutLanguageServer(log, { send, updateCheck: updateCheck(), latestPackageVersion: () => fetchLatestPackageVersion() });
const reader = new MessageReader(
    (message) => {
        if (message.method === "exit") {
            process.exit(server.exitCode);
        }
        const answer = server.handle(message);
        if (answer) {
            send(answer);
        }
    },
    (error) => log(`unreadable message: ${error.message}`)
);

process.stdin.on("data", (chunk: Buffer) => reader.push(chunk));
// An editor that goes away without saying exit closes the pipe, and the server should not outlive it.
process.stdin.on("end", () => process.exit(server.exitCode));
log(`started, Node ${process.version}`);
