/**
 * Starts the language server on standard input and output: `node server.js --stdio`. Visual Studio and Rider start it
 * this way. Anything written to standard output that is not a message would break the protocol, so the log goes to
 * standard error, which editors show in their language server output.
 */
import { MessageReader, encodeMessage } from "./jsonRpc.ts";
import { LayoutLanguageServer } from "./languageServer.ts";

const log = (line: string): void => {
    process.stderr.write(`[altinn-custom-components] ${line}\n`);
};

const server = new LayoutLanguageServer(log);
const reader = new MessageReader(
    (message) => {
        if (message.method === "exit") {
            process.exit(server.exitCode);
        }
        const answer = server.handle(message);
        if (answer) {
            process.stdout.write(encodeMessage(answer));
        }
    },
    (error) => log(`unreadable message: ${error.message}`)
);

process.stdin.on("data", (chunk: Buffer) => reader.push(chunk));
// An editor that goes away without saying exit closes the pipe, and the server should not outlive it.
process.stdin.on("end", () => process.exit(server.exitCode));
log(`started, Node ${process.version}`);
