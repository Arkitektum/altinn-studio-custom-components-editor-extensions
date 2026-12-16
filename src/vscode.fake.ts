/**
 * A stand-in for the parts of VS Code's API the extension uses, so `extension.test.mts` can activate it in plain Node and
 * call its providers the way the editor would. It records what the extension registers and lets a test open documents
 * and change settings. Behaviour is modelled on VS Code's where the extension depends on it (offsets and positions,
 * document filters, `get` with a default), and left out everywhere else.
 */

type Listener<T> = (value: T) => void;

export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number) {
        this.line = line;
        this.character = character;
    }
}

export class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position, end: Position) {
        this.start = start;
        this.end = end;
    }
}

export class Uri {
    readonly scheme: string;
    readonly fsPath: string;
    private constructor(scheme: string, fsPath: string) {
        this.scheme = scheme;
        this.fsPath = fsPath;
    }
    static file(path: string): Uri {
        return new Uri("file", path);
    }
    static parse(value: string): Uri {
        const colon = value.indexOf(":");
        return new Uri(value.slice(0, colon), value.slice(colon + 1));
    }
    toString(): string {
        return `${this.scheme}://${this.fsPath}`;
    }
}

export class Location {
    readonly uri: Uri;
    readonly range: Position | Range;
    constructor(uri: Uri, range: Position | Range) {
        this.uri = uri;
        this.range = range;
    }
}

/** Collects replacements per file, as VS Code's does, for a test to read back. */
export class WorkspaceEdit {
    readonly replacements: { uri: Uri; range: Range; newText: string }[] = [];
    replace(uri: Uri, range: Range, newText: string): void {
        this.replacements.push({ uri, range, newText });
    }
}

export class MarkdownString {
    readonly value: string;
    supportHtml = false;
    constructor(value: string) {
        this.value = value;
    }
}

export const CompletionItemKind = { Field: 4, Text: 18 };

export const CodeActionKind = { QuickFix: "quickfix" };

export class CodeAction {
    readonly title: string;
    readonly kind: string;
    edit?: WorkspaceEdit;
    isPreferred?: boolean;
    constructor(title: string, kind: string) {
        this.title = title;
        this.kind = kind;
    }
}
export const DiagnosticSeverity = { Error: 0, Warning: 1, Information: 2, Hint: 3 };

export const DiagnosticTag = { Unnecessary: 1, Deprecated: 2 };

export class CompletionItem {
    readonly label: string | { label: string; description?: string };
    readonly kind: number;
    range?: Range;
    insertText?: string;
    filterText?: string;
    sortText?: string;
    detail?: string;
    documentation?: MarkdownString;
    constructor(label: string | { label: string; description?: string }, kind: number) {
        this.label = label;
        this.kind = kind;
    }
}

export class Hover {
    readonly contents: MarkdownString | string;
    readonly range?: Range;
    constructor(contents: MarkdownString | string, range?: Range) {
        this.contents = contents;
        this.range = range;
    }
}

export class InlayHint {
    readonly position: Position;
    readonly label: string;
    paddingLeft?: boolean;
    tooltip?: MarkdownString;
    constructor(position: Position, label: string) {
        this.position = position;
        this.label = label;
    }
}

export class Diagnostic {
    readonly range: Range;
    readonly message: string;
    readonly severity: number;
    source?: string;
    tags?: number[];
    constructor(range: Range, message: string, severity: number) {
        this.range = range;
        this.message = message;
        this.severity = severity;
    }
}

export class EventEmitter<T> {
    private readonly listeners: Listener<T>[] = [];
    fired = 0;
    readonly event = (listener: Listener<T>): { dispose(): void } => {
        this.listeners.push(listener);
        return { dispose: () => undefined };
    };
    fire(value: T): void {
        this.fired++;
        this.listeners.forEach((listener) => listener(value));
    }
    dispose(): void {}
}

export class FakeDocument {
    readonly uri: Uri;
    readonly languageId: string;
    version = 1;
    private text: string;
    constructor(path: string, text: string, languageId = "json") {
        this.uri = Uri.file(path);
        this.text = text;
        this.languageId = languageId;
    }
    getText(): string {
        return this.text;
    }
    setText(text: string): void {
        this.text = text;
        this.version++;
    }
    offsetAt(position: Position): number {
        const lines = this.text.split("\n");
        return lines.slice(0, position.line).reduce((sum, line) => sum + line.length + 1, 0) + position.character;
    }
    positionAt(offset: number): Position {
        const before = this.text.slice(0, offset);
        const line = before.split("\n").length - 1;
        return new Position(line, offset - (before.lastIndexOf("\n") + 1));
    }
}

interface DocumentFilter {
    language?: string;
    scheme?: string;
    pattern?: string;
}

/** VS Code's glob subset the extension uses: `**` for any folders, `*` within one. */
function globToRegExp(glob: string): RegExp {
    const source = glob
        .split("**/")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
        .join("(?:.*/)?");
    return new RegExp(`^${source.startsWith("(?:") ? "" : "(?:.*/)?"}${source}$`);
}

function matchScore(selector: DocumentFilter, document: FakeDocument): number {
    if (selector.language && selector.language !== document.languageId) {
        return 0;
    }
    if (selector.scheme && selector.scheme !== document.uri.scheme) {
        return 0;
    }
    if (selector.pattern && !globToRegExp(selector.pattern).test(document.uri.fsPath.replace(/\\/g, "/"))) {
        return 0;
    }
    return 10;
}

/** What the extension registered, and the state a test controls. */
export const fake = {
    settings: {} as Record<string, unknown>,
    documents: [] as FakeDocument[],
    completion: [] as {
        selector: DocumentFilter;
        provider: { provideCompletionItems(d: FakeDocument, p: Position): CompletionItem[] | undefined };
    }[],
    hover: [] as { selector: DocumentFilter; provider: { provideHover(d: FakeDocument, p: Position): Hover | undefined } }[],
    inlayHints: [] as {
        selector: DocumentFilter;
        provider: { provideInlayHints(d: FakeDocument, r: Range): InlayHint[]; onDidChangeInlayHints: unknown };
    }[],
    definition: [] as { selector: DocumentFilter; provider: { provideDefinition(d: FakeDocument, p: Position): Location[] | undefined } }[],
    codeActions: [] as {
        selector: DocumentFilter;
        provider: { provideCodeActions(d: FakeDocument, r: Range): CodeAction[] };
        metadata: unknown;
    }[],
    references: [] as {
        selector: DocumentFilter;
        provider: { provideReferences(d: FakeDocument, p: Position, c: { includeDeclaration: boolean }): Location[] | undefined };
    }[],
    rename: [] as {
        selector: DocumentFilter;
        provider: {
            prepareRename(d: FakeDocument, p: Position): { range: Range; placeholder: string };
            provideRenameEdits(d: FakeDocument, p: Position, newName: string): WorkspaceEdit | undefined;
        };
    }[],
    diagnostics: new Map() as Map<string, Diagnostic[]>,
    commands: new Map() as Map<string, (...args: unknown[]) => unknown>,
    /** Commands the extension ran, with what they were given. */
    executed: [] as { id: string; args: unknown[] }[],
    /** Called when the extension runs a command, before it is recorded, so a test can look at its arguments while they exist. */
    onExecute: undefined as ((id: string, args: unknown[]) => void) | undefined,
    /** Messages shown, and the answers given to them in turn (undefined, as when a message is closed, once they run out). */
    messages: [] as { kind: "information" | "error"; message: string; actions: string[] }[],
    answers: [] as (string | undefined)[],
    opened: [] as string[],
    /** Each file watcher made, with its glob, and a way to tell its listeners a file changed. */
    watchers: [] as { glob: string; fire(kind: "change" | "create" | "delete"): void }[],
    listeners: {
        open: [] as Listener<FakeDocument>[],
        change: [] as Listener<{ document: FakeDocument }>[],
        close: [] as Listener<FakeDocument>[],
        configuration: [] as Listener<{ affectsConfiguration(section: string): boolean }>[]
    },
    reset(): void {
        this.settings = {};
        this.documents = [];
        this.completion = [];
        this.hover = [];
        this.inlayHints = [];
        this.definition = [];
        this.rename = [];
        this.references = [];
        this.codeActions = [];
        this.diagnostics.clear();
        this.commands.clear();
        this.executed = [];
        this.onExecute = undefined;
        this.messages = [];
        this.answers = [];
        this.opened = [];
        this.listeners = { open: [], change: [], close: [], configuration: [] };
        this.watchers = [];
    }
};

const disposable = { dispose: () => undefined };

export const languages = {
    match: (selector: DocumentFilter, document: FakeDocument): number => matchScore(selector, document),
    registerCompletionItemProvider: (selector: DocumentFilter, provider: (typeof fake.completion)[number]["provider"]) => {
        fake.completion.push({ selector, provider });
        return disposable;
    },
    registerHoverProvider: (selector: DocumentFilter, provider: (typeof fake.hover)[number]["provider"]) => {
        fake.hover.push({ selector, provider });
        return disposable;
    },
    registerInlayHintsProvider: (selector: DocumentFilter, provider: (typeof fake.inlayHints)[number]["provider"]) => {
        fake.inlayHints.push({ selector, provider });
        return disposable;
    },
    registerDefinitionProvider: (selector: DocumentFilter, provider: (typeof fake.definition)[number]["provider"]) => {
        fake.definition.push({ selector, provider });
        return disposable;
    },
    registerCodeActionsProvider: (selector: DocumentFilter, provider: (typeof fake.codeActions)[number]["provider"], metadata: unknown) => {
        fake.codeActions.push({ selector, provider, metadata });
        return disposable;
    },
    registerReferenceProvider: (selector: DocumentFilter, provider: (typeof fake.references)[number]["provider"]) => {
        fake.references.push({ selector, provider });
        return disposable;
    },
    registerRenameProvider: (selector: DocumentFilter, provider: (typeof fake.rename)[number]["provider"]) => {
        fake.rename.push({ selector, provider });
        return disposable;
    },
    createDiagnosticCollection: () => ({
        set: (uri: Uri, diagnostics: Diagnostic[]) => fake.diagnostics.set(uri.toString(), diagnostics),
        delete: (uri: Uri) => fake.diagnostics.delete(uri.toString()),
        dispose: () => undefined
    })
};

export const workspace = {
    get textDocuments(): FakeDocument[] {
        return fake.documents;
    },
    getConfiguration: (section: string) => ({
        get: (key: string, defaultValue?: unknown) => {
            const full = `${section}.${key}`;
            return full in fake.settings ? fake.settings[full] : defaultValue;
        }
    }),
    createFileSystemWatcher: (glob: string) => {
        const listeners: Record<"change" | "create" | "delete", (() => void)[]> = { change: [], create: [], delete: [] };
        fake.watchers.push({ glob, fire: (kind) => listeners[kind].forEach((listener) => listener()) });
        return {
            onDidChange: (listener: () => void) => (listeners.change.push(listener), disposable),
            onDidCreate: (listener: () => void) => (listeners.create.push(listener), disposable),
            onDidDelete: (listener: () => void) => (listeners.delete.push(listener), disposable),
            dispose: () => undefined
        };
    },
    onDidOpenTextDocument: (listener: Listener<FakeDocument>) => (fake.listeners.open.push(listener), disposable),
    onDidChangeTextDocument: (listener: Listener<{ document: FakeDocument }>) => (fake.listeners.change.push(listener), disposable),
    onDidCloseTextDocument: (listener: Listener<FakeDocument>) => (fake.listeners.close.push(listener), disposable),
    onDidChangeConfiguration: (listener: Listener<{ affectsConfiguration(section: string): boolean }>) => (
        fake.listeners.configuration.push(listener),
        disposable
    )
};

export const ExtensionMode = { Production: 1, Development: 2, Test: 3 };

export const commands = {
    registerCommand: (id: string, callback: (...args: unknown[]) => unknown) => (fake.commands.set(id, callback), disposable),
    executeCommand: async (id: string, ...args: unknown[]) => {
        fake.onExecute?.(id, args);
        fake.executed.push({ id, args });
    }
};

export const ProgressLocation = { SourceControl: 1, Window: 10, Notification: 15 };

function showMessage(kind: "information" | "error") {
    return async (message: string, ...actions: string[]): Promise<string | undefined> => {
        fake.messages.push({ kind, message, actions });
        return fake.answers.shift();
    };
}

export const window = {
    showInformationMessage: showMessage("information"),
    showErrorMessage: showMessage("error"),
    withProgress: <T>(_options: unknown, task: () => Promise<T>): Promise<T> => task()
};

export const env = {
    openExternal: async (uri: Uri) => (fake.opened.push(`${uri.scheme}:${uri.fsPath}`), true)
};
