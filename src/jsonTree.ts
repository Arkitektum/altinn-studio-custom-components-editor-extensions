/**
 * A JSON reader that keeps the position of every value, and keeps going through a document that is half typed.
 *
 * `JSON.parse` gives up on the first error and says nothing about where a value sits, and both are needed here: a layout
 * is usually invalid at the very moment completion is asked for, and every feature works from offsets in the text.
 * Whatever comes before the first error is read as usual, and a container left open there ends where the text does.
 */

export interface JsonString {
    type: "string";
    /** Offset of the opening quote. */
    offset: number;
    /** Length including both quotes, or up to the end of the line when the string is not closed. */
    length: number;
    /** The decoded value, escapes resolved. */
    value: string;
    closed: boolean;
}

export interface JsonLiteral {
    type: "number" | "boolean" | "null";
    offset: number;
    length: number;
}

export interface JsonProperty {
    key: JsonString;
    value?: JsonNode;
}

export interface JsonObject {
    type: "object";
    offset: number;
    length: number;
    properties: JsonProperty[];
}

export interface JsonArray {
    type: "array";
    offset: number;
    length: number;
    items: JsonNode[];
}

export type JsonNode = JsonString | JsonLiteral | JsonObject | JsonArray;

/** One step from a container to the value inside it: a property name in an object, an index in an array. */
export type JsonSegment = string | number;

/** A value and every container above it, outermost first, with the step taken from each into the next. */
export interface JsonLocation {
    node: JsonNode;
    /** The containers from the root down to the value's parent. */
    ancestors: (JsonObject | JsonArray)[];
    /** The steps from the root to the value, one per ancestor. */
    path: JsonSegment[];
    /** Whether the value is a property name rather than a value. */
    isKey: boolean;
}

/** Reads the document, or as much of it as reads cleanly. Undefined when not even the first value can be read. */
export function parseJsonTree(text: string): JsonNode | undefined {
    const reader = new Reader(text);
    reader.skipWhitespace();
    return reader.readValue();
}

/** The string, number, boolean or null at the offset, with its path, or undefined when the offset is between values. */
export function findLocationAt(root: JsonNode | undefined, offset: number): JsonLocation | undefined {
    if (!root) {
        return undefined;
    }
    const ancestors: (JsonObject | JsonArray)[] = [];
    const path: JsonSegment[] = [];
    let node: JsonNode = root;
    for (;;) {
        if (node.type === "object") {
            const property = node.properties.find(
                (candidate) => contains(candidate.key, offset) || (candidate.value !== undefined && contains(candidate.value, offset))
            );
            if (!property) {
                return undefined;
            }
            ancestors.push(node);
            path.push(property.key.value);
            if (contains(property.key, offset)) {
                return { node: property.key, ancestors, path, isKey: true };
            }
            node = property.value as JsonNode;
        } else if (node.type === "array") {
            const index = node.items.findIndex((item) => contains(item, offset));
            const item = node.items[index];
            if (!item) {
                return undefined;
            }
            ancestors.push(node);
            path.push(index);
            node = item;
        } else {
            return contains(node, offset) ? { node, ancestors, path, isKey: false } : undefined;
        }
    }
}

/** Calls the visitor for every string that is a value (not a property name), with its location. */
export function visitStrings(root: JsonNode | undefined, visit: (location: JsonLocation) => void): void {
    const walk = (node: JsonNode, ancestors: (JsonObject | JsonArray)[], path: JsonSegment[]): void => {
        if (node.type === "string") {
            visit({ node, ancestors, path, isKey: false });
        } else if (node.type === "object") {
            for (const property of node.properties) {
                if (property.value) {
                    walk(property.value, [...ancestors, node], [...path, property.key.value]);
                }
            }
        } else if (node.type === "array") {
            node.items.forEach((item, index) => walk(item, [...ancestors, node], [...path, index]));
        }
    };
    if (root) {
        walk(root, [], []);
    }
}

/**
 * Whether the offset falls on the node. A string counts from just after its opening quote up to and including the
 * position of its closing quote, which is where the cursor sits while typing inside it. Other values count from their
 * first character to just after their last.
 */
function contains(node: JsonNode, offset: number): boolean {
    if (node.type === "string") {
        const end = node.closed ? node.offset + node.length - 1 : node.offset + node.length;
        return offset > node.offset && offset <= end;
    }
    return offset >= node.offset && offset <= node.offset + node.length;
}

const ESCAPES: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };

class Reader {
    private position = 0;
    private readonly text: string;

    constructor(text: string) {
        this.text = text;
    }

    skipWhitespace(): void {
        const text = this.text;
        while (this.position < text.length) {
            const char = text[this.position];
            if (char === " " || char === "\t" || char === "\n" || char === "\r" || char === "﻿") {
                this.position++;
            } else if (char === "/" && text[this.position + 1] === "/") {
                const end = text.indexOf("\n", this.position);
                this.position = end === -1 ? text.length : end;
            } else if (char === "/" && text[this.position + 1] === "*") {
                const end = text.indexOf("*/", this.position + 2);
                this.position = end === -1 ? text.length : end + 2;
            } else {
                return;
            }
        }
    }

    readValue(): JsonNode | undefined {
        const char = this.text[this.position];
        if (char === "{") {
            return this.readObject();
        }
        if (char === "[") {
            return this.readArray();
        }
        if (char === '"') {
            return this.readString();
        }
        return this.readLiteral();
    }

    private readObject(): JsonObject {
        const node: JsonObject = { type: "object", offset: this.position, length: 0, properties: [] };
        this.position++;
        for (;;) {
            this.skipWhitespace();
            if (this.text[this.position] === "}") {
                this.position++;
                break;
            }
            if (this.text[this.position] !== '"') {
                break;
            }
            const property: JsonProperty = { key: this.readString() };
            node.properties.push(property);
            this.skipWhitespace();
            if (this.text[this.position] !== ":") {
                break;
            }
            this.position++;
            this.skipWhitespace();
            property.value = this.readValue();
            if (!property.value) {
                break;
            }
            this.skipWhitespace();
            if (this.text[this.position] === ",") {
                this.position++;
            } else if (this.text[this.position] !== "}") {
                break;
            }
        }
        node.length = this.position - node.offset;
        return node;
    }

    private readArray(): JsonArray {
        const node: JsonArray = { type: "array", offset: this.position, length: 0, items: [] };
        this.position++;
        for (;;) {
            this.skipWhitespace();
            if (this.text[this.position] === "]") {
                this.position++;
                break;
            }
            const item = this.readValue();
            if (!item) {
                break;
            }
            node.items.push(item);
            this.skipWhitespace();
            if (this.text[this.position] === ",") {
                this.position++;
            } else if (this.text[this.position] !== "]") {
                break;
            }
        }
        node.length = this.position - node.offset;
        return node;
    }

    /** Reads a string starting at its opening quote. One left open ends at the end of its line. */
    private readString(): JsonString {
        const text = this.text;
        const offset = this.position;
        let value = "";
        let position = offset + 1;
        let closed = false;
        while (position < text.length) {
            const char = text[position] as string;
            if (char === '"') {
                closed = true;
                position++;
                break;
            }
            if (char === "\n" || char === "\r") {
                break;
            }
            if (char === "\\") {
                const escaped = text[position + 1];
                if (escaped === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(position + 2, position + 6))) {
                    value += String.fromCharCode(parseInt(text.slice(position + 2, position + 6), 16));
                    position += 6;
                    continue;
                }
                if (escaped !== undefined && escaped in ESCAPES) {
                    value += ESCAPES[escaped];
                    position += 2;
                    continue;
                }
            }
            value += char;
            position++;
        }
        this.position = position;
        return { type: "string", offset, length: position - offset, value, closed };
    }

    private readLiteral(): JsonLiteral | undefined {
        const match = /^[A-Za-z0-9+\-.]+/.exec(this.text.slice(this.position, this.position + 64));
        if (!match) {
            return undefined;
        }
        const word = match[0];
        const type = word === "true" || word === "false" ? "boolean" : word === "null" ? "null" : "number";
        const node: JsonLiteral = { type, offset: this.position, length: word.length };
        this.position += word.length;
        return node;
    }
}

/** Whether the whole text is valid JSON, so that nothing in it is left unread. */
export function isValidJson(text: string): boolean {
    try {
        JSON.parse(text);
        return true;
    } catch {
        return false;
    }
}
