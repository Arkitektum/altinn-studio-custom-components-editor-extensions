/**
 * The framing the Language Server Protocol uses on standard input and output: each JSON-RPC message is preceded by a
 * `Content-Length` header giving its length in bytes, and a blank line.
 */

export interface JsonRpcError {
    code: number;
    message: string;
}

export interface JsonRpcMessage {
    jsonrpc: "2.0";
    id?: number | string | null;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: JsonRpcError;
}

/** JSON-RPC's error codes, and LSP's `RequestFailed` for a request that is understood but cannot be done, such as a refused rename. */
export const ERROR_CODES = { parseError: -32700, invalidRequest: -32600, methodNotFound: -32601, internalError: -32603, requestFailed: -32803 };

const HEADER_END = Buffer.from("\r\n\r\n");

/**
 * Collects the bytes as they arrive, which may split a message or hold several, and calls `onMessage` for each whole
 * message. A message that is not JSON is reported to `onError` and skipped.
 */
export class MessageReader {
    private buffer: Buffer = Buffer.alloc(0);
    private readonly onMessage: (message: JsonRpcMessage) => void;
    private readonly onError: (error: Error) => void;

    constructor(onMessage: (message: JsonRpcMessage) => void, onError: (error: Error) => void) {
        this.onMessage = onMessage;
        this.onError = onError;
    }

    push(chunk: Buffer): void {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        for (;;) {
            const headerEnd = this.buffer.indexOf(HEADER_END);
            if (headerEnd === -1) {
                return;
            }
            const header = this.buffer.subarray(0, headerEnd).toString("ascii");
            const length = Number(/^Content-Length:\s*(\d+)\s*$/im.exec(header)?.[1]);
            if (!Number.isInteger(length)) {
                // A header without a length can never be read, so drop it and look for the next one.
                this.buffer = this.buffer.subarray(headerEnd + HEADER_END.length);
                this.onError(new Error(`A message header has no Content-Length: ${JSON.stringify(header)}`));
                continue;
            }
            const start = headerEnd + HEADER_END.length;
            if (this.buffer.length < start + length) {
                return;
            }
            const body = this.buffer.subarray(start, start + length).toString("utf8");
            this.buffer = this.buffer.subarray(start + length);
            let message: JsonRpcMessage;
            try {
                message = JSON.parse(body) as JsonRpcMessage;
            } catch (error) {
                this.onError(error as Error);
                continue;
            }
            this.onMessage(message);
        }
    }
}

/** A message with its header, ready to write. */
export function encodeMessage(message: JsonRpcMessage): Buffer {
    const body = Buffer.from(JSON.stringify(message), "utf8");
    return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]);
}
