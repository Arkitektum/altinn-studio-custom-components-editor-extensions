namespace AltinnCustomComponents.VisualStudio;

using System.ComponentModel.Composition;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Language.Intellisense;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Utilities;
using Newtonsoft.Json.Linq;

/// <summary>
/// The hover on a text id in a layout, or on an entry's id in one of the app's resource files: what it says in each of
/// the app's languages and where each text comes from, and in a resource file the layouts that name it.
/// </summary>
[Export(typeof(IAsyncQuickInfoSourceProvider))]
[Name("Altinn Custom Components text ids")]
[ContentType("JSON")]
internal sealed class LayoutQuickInfoSourceProvider : IAsyncQuickInfoSourceProvider
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    public IAsyncQuickInfoSource TryCreateQuickInfoSource(ITextBuffer textBuffer) =>
        textBuffer.Properties.GetOrCreateSingletonProperty(() => new LayoutQuickInfoSource(textBuffer, this.Server));
}

internal sealed class LayoutQuickInfoSource : IAsyncQuickInfoSource
{
    private readonly ITextBuffer buffer;
    private readonly LayoutServer server;

    public LayoutQuickInfoSource(ITextBuffer buffer, LayoutServer server)
    {
        this.buffer = buffer;
        this.server = server;
    }

    public async Task<QuickInfoItem?> GetQuickInfoItemAsync(IAsyncQuickInfoSession session, CancellationToken cancellationToken)
    {
        string? path = LayoutFiles.PathOf(this.buffer);
        SnapshotPoint? trigger = session.GetTriggerPoint(this.buffer.CurrentSnapshot);
        if (!(LayoutFiles.IsLayout(path) || LayoutFiles.IsAppResource(path)) || trigger is null)
        {
            return null;
        }

        ITextSnapshot snapshot = trigger.Value.Snapshot;
        (int line, int character) = LayoutFiles.PositionOf(trigger.Value);
        JToken? info = await this.server.RequestAsync(
            snapshot,
            path!,
            "altinn/textInfo",
            new JObject { ["position"] = new JObject { ["line"] = line, ["character"] = character } },
            cancellationToken).ConfigureAwait(false);
        if (info?["range"] is not JObject range)
        {
            return null;
        }

        SnapshotPoint start = LayoutFiles.PointAt(snapshot, (int)range["start"]!["line"]!, (int)range["start"]!["character"]!);
        SnapshotPoint end = LayoutFiles.PointAt(snapshot, (int)range["end"]!["line"]!, (int)range["end"]!["character"]!);
        ITrackingSpan span = snapshot.CreateTrackingSpan(new SnapshotSpan(start, end), SpanTrackingMode.EdgeInclusive);
        return new QuickInfoItem(span, TextElements.Describe(info));
    }

    public void Dispose()
    {
    }
}
