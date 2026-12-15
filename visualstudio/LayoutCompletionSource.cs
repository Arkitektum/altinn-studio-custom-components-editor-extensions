namespace AltinnCustomComponents.VisualStudio;

using System.Collections.Immutable;
using System.ComponentModel.Composition;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Language.Intellisense.AsyncCompletion;
using Microsoft.VisualStudio.Language.Intellisense.AsyncCompletion.Data;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Text.Adornments;
using Microsoft.VisualStudio.Text.Editor;
using Microsoft.VisualStudio.Utilities;
using Newtonsoft.Json.Linq;

/// <summary>
/// Completion of text ids in a layout. Each row leads with the id's text and has the id beside it, as in VS Code, and
/// choosing it puts the id between the quotes. The selected row's details show the id's texts in every language. Inside
/// `dataModelBindings` the rows are the data model's paths instead, with each path's type beside it.
/// </summary>
[Export(typeof(IAsyncCompletionSourceProvider))]
[Name("Altinn Custom Components text ids")]
[ContentType("JSON")]
internal sealed class LayoutCompletionSourceProvider : IAsyncCompletionSourceProvider
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    public IAsyncCompletionSource GetOrCreate(ITextView textView) =>
        textView.Properties.GetOrCreateSingletonProperty(() => new LayoutCompletionSource(this.Server));
}

internal sealed class LayoutCompletionSource : IAsyncCompletionSource
{
    private const string IdProperty = "AltinnCustomComponents.Id";
    private const string PathProperty = "AltinnCustomComponents.Path";

    private readonly LayoutServer server;

    public LayoutCompletionSource(LayoutServer server)
    {
        this.server = server;
    }

    /// <summary>
    /// Takes part only inside a string in a layout file, and offers to replace what is between its quotes. Whether the
    /// string is a text id is the server's to say, in GetCompletionContextAsync: this runs on the UI thread and cannot wait.
    /// </summary>
    public CompletionStartData InitializeCompletion(CompletionTrigger trigger, SnapshotPoint triggerLocation, CancellationToken token)
    {
        if (!LayoutFiles.IsLayout(LayoutFiles.PathOf(triggerLocation.Snapshot.TextBuffer)))
        {
            return CompletionStartData.DoesNotParticipateInCompletion;
        }

        ITextSnapshotLine line = triggerLocation.GetContainingLine();
        string text = line.GetText();
        int column = triggerLocation.Position - line.Start.Position;
        int? open = null;
        for (int i = 0; i < column; i++)
        {
            if (text[i] == '\\')
            {
                i++;
            }
            else if (text[i] == '"')
            {
                open = open is null ? i : null;
            }
        }

        if (open is null)
        {
            return CompletionStartData.DoesNotParticipateInCompletion;
        }

        int close = column;
        while (close < text.Length && text[close] != '"')
        {
            close += text[close] == '\\' ? 2 : 1;
        }

        close = System.Math.Min(close, text.Length);
        SnapshotSpan applicable = new(triggerLocation.Snapshot, Span.FromBounds(line.Start.Position + open.Value + 1, line.Start.Position + close));
        return new CompletionStartData(CompletionParticipation.ProvidesItems, applicable);
    }

    public async Task<CompletionContext> GetCompletionContextAsync(IAsyncCompletionSession session, CompletionTrigger trigger, SnapshotPoint triggerLocation, SnapshotSpan applicableToSpan, CancellationToken token)
    {
        string? path = LayoutFiles.PathOf(triggerLocation.Snapshot.TextBuffer);
        if (path is null)
        {
            return CompletionContext.Empty;
        }

        (int line, int character) = LayoutFiles.PositionOf(triggerLocation);
        JToken? list = await this.server.RequestAsync(
            triggerLocation.Snapshot,
            path,
            "textDocument/completion",
            new JObject { ["position"] = new JObject { ["line"] = line, ["character"] = character } },
            token).ConfigureAwait(false);
        if (list?["items"] is not JArray items)
        {
            return CompletionContext.Empty;
        }

        ImmutableArray<CompletionItem> rows = items.Select(item =>
        {
            string id = (string?)item["textEdit"]?["newText"] ?? (string?)item["label"] ?? string.Empty;
            CompletionItem row = new(
                displayText: (string?)item["label"] ?? id,
                source: this,
                icon: null!,
                filters: ImmutableArray<CompletionFilter>.Empty,
                suffix: (string?)item["labelDetails"]?["description"] ?? id,
                insertText: id,
                sortText: (string?)item["sortText"] ?? id,
                filterText: (string?)item["filterText"] ?? id,
                attributeIcons: ImmutableArray<ImageElement>.Empty);
            row.Properties.AddProperty(IdProperty, id);
            row.Properties.AddProperty(PathProperty, path);
            return row;
        }).ToImmutableArray();
        return new CompletionContext(rows);
    }

    public async Task<object?> GetDescriptionAsync(IAsyncCompletionSession session, CompletionItem item, CancellationToken token)
    {
        if (!item.Properties.TryGetProperty(IdProperty, out string id) || !item.Properties.TryGetProperty(PathProperty, out string path))
        {
            return null;
        }

        JToken? info = await this.server.RequestAsync(
            session.TextView.TextSnapshot,
            path,
            "altinn/textInfo",
            new JObject { ["id"] = id },
            token).ConfigureAwait(false);
        return info is null ? null : TextElements.Describe(info);
    }
}
