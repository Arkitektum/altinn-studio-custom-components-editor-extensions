import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { MessageReader, encodeMessage } from "./jsonRpc.ts";
import type { JsonRpcMessage } from "./jsonRpc.ts";

function collect(): { reader: MessageReader; messages: JsonRpcMessage[]; errors: Error[] } {
    const messages: JsonRpcMessage[] = [];
    const errors: Error[] = [];
    return {
        reader: new MessageReader(
            (message) => messages.push(message),
            (error) => errors.push(error)
        ),
        messages,
        errors
    };
}

describe("encodeMessage", () => {
    it("gives the length in bytes, not characters", () => {
        const encoded = encodeMessage({ jsonrpc: "2.0", id: 1, result: "Søknad" }).toString("utf8");
        const body = JSON.stringify({ jsonrpc: "2.0", id: 1, result: "Søknad" });
        assert.equal(encoded, `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
        assert.notEqual(Buffer.byteLength(body), body.length);
    });
});

describe("MessageReader", () => {
    it("reads a message split across chunks, even inside a multi-byte letter", () => {
        const { reader, messages } = collect();
        const bytes = encodeMessage({ jsonrpc: "2.0", method: "x", params: { text: "æøå" } });
        const split = bytes.indexOf(Buffer.from("æ")) + 1;
        reader.push(bytes.subarray(0, 10));
        reader.push(bytes.subarray(10, split));
        assert.equal(messages.length, 0);
        reader.push(bytes.subarray(split));
        assert.deepEqual(messages, [{ jsonrpc: "2.0", method: "x", params: { text: "æøå" } }]);
    });

    it("reads several messages from one chunk", () => {
        const { reader, messages } = collect();
        reader.push(Buffer.concat([encodeMessage({ jsonrpc: "2.0", id: 1 }), encodeMessage({ jsonrpc: "2.0", id: 2 })]));
        assert.deepEqual(
            messages.map((message) => message.id),
            [1, 2]
        );
    });

    it("accepts other headers and any case", () => {
        const { reader, messages } = collect();
        const body = '{"jsonrpc":"2.0","id":3}';
        reader.push(Buffer.from(`content-type: application/vscode-jsonrpc; charset=utf-8\r\ncontent-length: ${body.length}\r\n\r\n${body}`));
        assert.equal(messages[0]?.id, 3);
    });

    it("reports a header without a length or a body that is not JSON, and reads on", () => {
        const { reader, messages, errors } = collect();
        reader.push(Buffer.from("X-Other: 1\r\n\r\n"));
        reader.push(Buffer.concat([Buffer.from("Content-Length: 5\r\n\r\n{oops"), encodeMessage({ jsonrpc: "2.0", id: 4 })]));
        assert.equal(errors.length, 2);
        assert.deepEqual(
            messages.map((message) => message.id),
            [4]
        );
    });
});
