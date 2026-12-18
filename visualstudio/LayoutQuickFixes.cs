namespace AltinnCustomComponents.VisualStudio;

using System;
using System.Collections.Generic;
using System.ComponentModel.Composition;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Imaging.Interop;
using Microsoft.VisualStudio.Language.Intellisense;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Text.Editor;
using Microsoft.VisualStudio.Utilities;
using Newtonsoft.Json.Linq;

/// <summary>
/// The light bulb (Ctrl+.) on a copy of a package text in one of the app's resource files: remove that entry, or every
/// copy in the file. The server's `textDocument/codeAction` answers with the edits, the same ones VS Code and Rider apply.
/// </summary>
[Export(typeof(ISuggestedActionsSourceProvider))]
[Name("Altinn Custom Components copies of package texts")]
[ContentType("JSON")]
internal sealed class LayoutQuickFixSourceProvider : ISuggestedActionsSourceProvider
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    public ISuggestedActionsSource? CreateSuggestedActionsSource(ITextView textView, ITextBuffer textBuffer) =>
        LayoutFiles.IsAppResource(LayoutFiles.PathOf(textBuffer)) ? new LayoutQuickFixSource(textBuffer, this.Server) : null;
}

internal sealed class LayoutQuickFixSource : ISuggestedActionsSource
{
    private readonly ITextBuffer buffer;
    private readonly LayoutServer server;

    /// <summary>
    /// The actions last found, for the range they were asked for. Visual Studio asks whether there are any without
    /// waiting, then for the actions themselves on the UI thread, which must not wait for the server.
    /// </summary>
    private (SnapshotSpan Range, IReadOnlyList<RemoveCopyAction> Actions)? found;

    public LayoutQuickFixSource(ITextBuffer buffer, LayoutServer server)
    {
        this.buffer = buffer;
        this.server = server;
    }

    // The actions depend only on the text and the range, which Visual Studio asks about again after each change.
    public event EventHandler<EventArgs>? SuggestedActionsChanged
    {
        add { }
        remove { }
    }

    public async Task<bool> HasSuggestedActionsAsync(ISuggestedActionCategorySet requestedActionCategories, SnapshotSpan range, CancellationToken cancellationToken)
    {
        string? path = LayoutFiles.PathOf(this.buffer);
        if (path is null)
        {
            return false;
        }

        (int startLine, int startCharacter) = LayoutFiles.PositionOf(range.Start);
        (int endLine, int endCharacter) = LayoutFiles.PositionOf(range.End);
        JToken? answer = await this.server.RequestAsync(
            range.Snapshot,
            path,
            "textDocument/codeAction",
            new JObject
            {
                ["range"] = new JObject
                {
                    ["start"] = new JObject { ["line"] = startLine, ["character"] = startCharacter },
                    ["end"] = new JObject { ["line"] = endLine, ["character"] = endCharacter },
                },
                ["context"] = new JObject { ["diagnostics"] = new JArray() },
            },
            cancellationToken).ConfigureAwait(false);

        string uri = new Uri(path).AbsoluteUri;
        List<RemoveCopyAction> actions = (answer as JArray ?? new JArray())
            .Select(action => RemoveCopyAction.From(action, uri, range.Snapshot, this.buffer))
            .OfType<RemoveCopyAction>()
            .ToList();
        this.found = (range, actions);
        return actions.Count > 0;
    }

    public IEnumerable<SuggestedActionSet> GetSuggestedActions(ISuggestedActionCategorySet requestedActionCategories, SnapshotSpan range, CancellationToken cancellationToken)
    {
        if (this.found is not { } last || last.Range != range || last.Actions.Count == 0)
        {
            return Enumerable.Empty<SuggestedActionSet>();
        }

        return new[] { new SuggestedActionSet(PredefinedSuggestedActionCategoryNames.CodeFix, last.Actions, priority: SuggestedActionSetPriority.Medium) };
    }

    public bool TryGetTelemetryId(out Guid telemetryId)
    {
        telemetryId = Guid.Empty;
        return false;
    }

    public void Dispose()
    {
    }
}

/// <summary>One of the server's quick fixes: its title, and its edits to this file, tracked so they still apply after typing.</summary>
internal sealed class RemoveCopyAction : ISuggestedAction
{
    private readonly ITextBuffer buffer;
    private readonly IReadOnlyList<(ITrackingSpan Span, string NewText)> edits;

    private RemoveCopyAction(string title, ITextBuffer buffer, IReadOnlyList<(ITrackingSpan Span, string NewText)> edits)
    {
        this.DisplayText = title;
        this.buffer = buffer;
        this.edits = edits;
    }

    public string DisplayText { get; }

    public bool HasActionSets => false;

    public bool HasPreview => false;

    public ImageMoniker IconMoniker => default;

    public string? IconAutomationText => null;

    public string? InputGestureText => null;

    /// <summary>
    /// The action, or null when the server's answer has no title or no edits to this file. An action that also changes
    /// other files is left out too, such as switching to a package id, which edits the app's layouts: only this buffer
    /// can be edited here, and applying part of it would remove the text the layouts still name.
    /// </summary>
    public static RemoveCopyAction? From(JToken action, string uri, ITextSnapshot snapshot, ITextBuffer buffer)
    {
        string? title = (string?)action["title"];
        JObject? files = action["edit"]?["changes"] as JObject;
        JArray? changes = files?[uri] as JArray;
        if (title is null || changes is null || changes.Count == 0 || files!.Count > 1)
        {
            return null;
        }

        List<(ITrackingSpan, string)> edits = new();
        foreach (JToken change in changes)
        {
            SnapshotPoint start = LayoutFiles.PointAt(snapshot, (int)change["range"]!["start"]!["line"]!, (int)change["range"]!["start"]!["character"]!);
            SnapshotPoint end = LayoutFiles.PointAt(snapshot, (int)change["range"]!["end"]!["line"]!, (int)change["range"]!["end"]!["character"]!);
            edits.Add((snapshot.CreateTrackingSpan(new SnapshotSpan(start, end), SpanTrackingMode.EdgeExclusive), (string?)change["newText"] ?? string.Empty));
        }

        return new RemoveCopyAction(title, buffer, edits);
    }

    public Task<IEnumerable<SuggestedActionSet>?> GetActionSetsAsync(CancellationToken cancellationToken) =>
        Task.FromResult<IEnumerable<SuggestedActionSet>?>(null);

    public Task<object?> GetPreviewAsync(CancellationToken cancellationToken) => Task.FromResult<object?>(null);

    /// <summary>Applies every edit in one change, so one undo puts the entries back.</summary>
    public void Invoke(CancellationToken cancellationToken)
    {
        ITextSnapshot current = this.buffer.CurrentSnapshot;
        using ITextEdit edit = this.buffer.CreateEdit();
        foreach ((ITrackingSpan span, string newText) in this.edits)
        {
            edit.Replace(span.GetSpan(current), newText);
        }

        edit.Apply();
    }

    public bool TryGetTelemetryId(out Guid telemetryId)
    {
        telemetryId = Guid.Empty;
        return false;
    }

    public void Dispose()
    {
    }
}
