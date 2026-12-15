namespace AltinnCustomComponents.VisualStudio;

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Threading;
using Newtonsoft.Json.Linq;

/// <summary>
/// A warning or hint on an id in a layout: the string it covers, what is wrong, and whether it is only a hint (the
/// server's severity 4), such as an id without a text in one of the app's languages.
/// </summary>
internal sealed class LayoutWarning
{
    public LayoutWarning(ITrackingSpan span, string message, bool isHint)
    {
        this.Span = span;
        this.Message = message;
        this.IsHint = isHint;
    }

    public ITrackingSpan Span { get; }

    public string Message { get; }

    public bool IsHint { get; }
}

/// <summary>An inline preview: the text shown after an id, at the id's closing quote.</summary>
internal sealed class LayoutPreview
{
    public LayoutPreview(ITrackingPoint point, string label)
    {
        this.Point = point;
        this.Label = label;
    }

    public ITrackingPoint Point { get; }

    public string Label { get; }
}

/// <summary>
/// The warnings and inline previews of one layout, from the server's `textDocument/diagnostic` and
/// `textDocument/inlayHint`, as in VS Code and Rider. They are asked for again a moment after each edit, and
/// <see cref="Changed"/> then tells the taggers that draw them to draw again.
/// </summary>
internal sealed class LayoutAnnotations
{
    /// <summary>How long typing must pause before the server is asked again.</summary>
    private const int DelayMilliseconds = 400;

    private readonly ITextBuffer buffer;
    private readonly LayoutServer server;
    private readonly JoinableTaskFactory joinableTaskFactory;
    private CancellationTokenSource? pending;

    private LayoutAnnotations(ITextBuffer buffer, LayoutServer server, JoinableTaskContext joinableTaskContext)
    {
        this.buffer = buffer;
        this.server = server;
        this.joinableTaskFactory = joinableTaskContext.Factory;
        this.buffer.ChangedLowPriority += (_, _) => this.Schedule();
        this.Schedule();
    }

    public event EventHandler? Changed;

    /// <summary>The layout as it is now, for taggers to say what to draw again.</summary>
    public ITextSnapshot Snapshot => this.buffer.CurrentSnapshot;

    public IReadOnlyList<LayoutWarning> Warnings { get; private set; } = Array.Empty<LayoutWarning>();

    public IReadOnlyList<LayoutPreview> Previews { get; private set; } = Array.Empty<LayoutPreview>();

    /// <summary>
    /// The annotations of a layout or of one of the app's resource files, shared by its taggers, or null for any other
    /// buffer. A resource file gets only hints, on entries that copy the package, and no previews.
    /// </summary>
    public static LayoutAnnotations? For(ITextBuffer buffer, LayoutServer server, JoinableTaskContext joinableTaskContext) =>
        LayoutFiles.IsLayout(LayoutFiles.PathOf(buffer)) || LayoutFiles.IsAppResource(LayoutFiles.PathOf(buffer))
            ? buffer.Properties.GetOrCreateSingletonProperty(() => new LayoutAnnotations(buffer, server, joinableTaskContext))
            : null;

    private void Schedule()
    {
        this.pending?.Cancel();
        CancellationTokenSource next = new();
        this.pending = next;
        _ = this.joinableTaskFactory.RunAsync(() => this.RefreshAsync(next.Token));
    }

    private async Task RefreshAsync(CancellationToken cancellationToken)
    {
        try
        {
            await Task.Delay(DelayMilliseconds, cancellationToken).ConfigureAwait(false);
            string? path = LayoutFiles.PathOf(this.buffer);
            if (path is null)
            {
                return;
            }

            ITextSnapshot snapshot = this.buffer.CurrentSnapshot;
            JToken? report = await this.server.RequestAsync(snapshot, path, "textDocument/diagnostic", new JObject(), cancellationToken).ConfigureAwait(false);
            JToken? hints = await this.server.RequestAsync(snapshot, path, "textDocument/inlayHint", new JObject(), cancellationToken).ConfigureAwait(false);
            cancellationToken.ThrowIfCancellationRequested();

            List<LayoutWarning> warnings = (report?["items"] as JArray ?? new JArray())
                .Select(item => new LayoutWarning(
                    snapshot.CreateTrackingSpan(SpanOf(snapshot, item["range"]), SpanTrackingMode.EdgeExclusive),
                    (string?)item["message"] ?? string.Empty,
                    (int?)item["severity"] == 4))
                .ToList();
            List<LayoutPreview> previews = (hints as JArray ?? new JArray())
                .Select(hint => new LayoutPreview(
                    snapshot.CreateTrackingPoint(PointOf(snapshot, hint["position"]).Position, PointTrackingMode.Negative),
                    (string?)hint["label"] ?? string.Empty))
                .ToList();

            await this.joinableTaskFactory.SwitchToMainThreadAsync(cancellationToken);
            this.Warnings = warnings;
            this.Previews = previews;
            this.Changed?.Invoke(this, EventArgs.Empty);
        }
        catch (OperationCanceledException)
        {
            // A newer edit asked again.
        }
    }

    private static SnapshotPoint PointOf(ITextSnapshot snapshot, JToken? position) =>
        LayoutFiles.PointAt(snapshot, (int?)position?["line"] ?? 0, (int?)position?["character"] ?? 0);

    private static SnapshotSpan SpanOf(ITextSnapshot snapshot, JToken? range) =>
        new(PointOf(snapshot, range?["start"]), PointOf(snapshot, range?["end"]));
}
