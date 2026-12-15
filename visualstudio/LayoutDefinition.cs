namespace AltinnCustomComponents.VisualStudio;

using System;
using System.Collections.Generic;
using System.ComponentModel.Composition;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.Commanding;
using Microsoft.VisualStudio.Language.Intellisense;
using Microsoft.VisualStudio.Text;
using Microsoft.VisualStudio.Text.Editor;
using Microsoft.VisualStudio.Text.Editor.Commanding.Commands;
using Microsoft.VisualStudio.Threading;
using Microsoft.VisualStudio.Utilities;
using Newtonsoft.Json.Linq;

/// <summary>
/// Go to definition on a text id in a layout: its entries in the resource files its texts come from, the preview
/// language's first, from the server's `textDocument/definition`. Visual Studio shows them in Peek, which opens the
/// resource file inside the layout, and the file can be promoted to a tab of its own from there. Opening a file in a tab
/// directly would take Visual Studio's Shell API, which the extension does not reference.
/// </summary>
internal static class LayoutDefinitions
{
    /// <summary>How long F12 waits for the server before leaving the command to Visual Studio.</summary>
    public const int TimeoutMilliseconds = 2000;

    /// <summary>The server's locations for the point, or an empty array when it is not on a known id.</summary>
    public static async Task<JArray> FindAsync(LayoutServer server, SnapshotPoint point, string path, CancellationToken cancellationToken)
    {
        (int line, int character) = LayoutFiles.PositionOf(point);
        JToken? locations = await server.RequestAsync(
            point.Snapshot,
            path,
            "textDocument/definition",
            new JObject { ["position"] = new JObject { ["line"] = line, ["character"] = character } },
            cancellationToken).ConfigureAwait(false);
        return locations as JArray ?? new JArray();
    }

    /// <summary>The file path of a `file:` URI from the server.</summary>
    public static string? PathOf(JToken location) =>
        Uri.TryCreate((string?)location["uri"], UriKind.Absolute, out Uri? uri) && uri.IsFile ? uri.LocalPath : null;
}

/// <summary>Takes F12 on a known id in a layout and opens Peek on it. Anything else is left to Visual Studio.</summary>
[Export(typeof(ICommandHandler))]
[ContentType("JSON")]
[Name("Altinn Custom Components go to definition")]
internal sealed class LayoutGoToDefinitionHandler : ICommandHandler<GoToDefinitionCommandArgs>
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    [Import]
    internal IPeekBroker PeekBroker { get; set; } = null!;

    [Import]
    internal JoinableTaskContext JoinableTaskContext { get; set; } = null!;

    public string DisplayName => "Altinn Custom Components go to definition";

    public CommandState GetCommandState(GoToDefinitionCommandArgs args) => CommandState.Unspecified;

    /// <summary>
    /// Runs on the UI thread and must answer whether it took the command, so it waits for the server, which answers in
    /// milliseconds, for at most <see cref="LayoutDefinitions.TimeoutMilliseconds"/>.
    /// </summary>
    public bool ExecuteCommand(GoToDefinitionCommandArgs args, CommandExecutionContext executionContext)
    {
        string? path = LayoutFiles.PathOf(args.SubjectBuffer);
        SnapshotPoint? caret = args.TextView.Caret.Position.Point.GetPoint(args.SubjectBuffer, PositionAffinity.Successor);
        if (!LayoutFiles.IsLayout(path) || caret is null)
        {
            return false;
        }

        using CancellationTokenSource timeout = new(LayoutDefinitions.TimeoutMilliseconds);
        JArray locations;
        try
        {
            locations = this.JoinableTaskContext.Factory.Run(() => LayoutDefinitions.FindAsync(this.Server, caret.Value, path!, timeout.Token));
        }
        catch (OperationCanceledException)
        {
            return false;
        }

        if (locations.Count == 0)
        {
            return false;
        }

        this.PeekBroker.TriggerPeekSession(args.TextView, PredefinedPeekRelationships.Definitions.Name);
        return true;
    }
}

/// <summary>Gives Peek Definition (Alt+F12, and F12 through the handler above) the entries of the id under the caret.</summary>
[Export(typeof(IPeekableItemSourceProvider))]
[ContentType("JSON")]
[Name("Altinn Custom Components text ids")]
[SupportsStandaloneFiles(true)]
internal sealed class LayoutPeekableItemSourceProvider : IPeekableItemSourceProvider
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    [Import]
    internal IPeekResultFactory PeekResultFactory { get; set; } = null!;

    [Import]
    internal JoinableTaskContext JoinableTaskContext { get; set; } = null!;

    public IPeekableItemSource? TryCreatePeekableItemSource(ITextBuffer textBuffer) =>
        textBuffer.Properties.GetOrCreateSingletonProperty(() => new LayoutPeekableItemSource(textBuffer, this));
}

internal sealed class LayoutPeekableItemSource : IPeekableItemSource
{
    private readonly ITextBuffer buffer;
    private readonly LayoutPeekableItemSourceProvider provider;

    public LayoutPeekableItemSource(ITextBuffer buffer, LayoutPeekableItemSourceProvider provider)
    {
        this.buffer = buffer;
        this.provider = provider;
    }

    /// <summary>
    /// Runs on the UI thread and cannot wait for the server, so it offers an item for any point in a layout. Whether the
    /// point is on a known id is found in <see cref="LayoutPeekResultSource.FindResults"/>.
    /// </summary>
    public void AugmentPeekSession(IPeekSession session, IList<IPeekableItem> peekableItems)
    {
        string? path = LayoutFiles.PathOf(this.buffer);
        SnapshotPoint? point = session.GetTriggerPoint(this.buffer.CurrentSnapshot);
        if (session.RelationshipName != PredefinedPeekRelationships.Definitions.Name || !LayoutFiles.IsLayout(path) || point is null)
        {
            return;
        }

        peekableItems.Add(new LayoutPeekableItem(this.provider, point.Value, path!));
    }

    public void Dispose()
    {
    }
}

internal sealed class LayoutPeekableItem : IPeekableItem
{
    private readonly LayoutPeekableItemSourceProvider provider;
    private readonly SnapshotPoint point;
    private readonly string path;

    public LayoutPeekableItem(LayoutPeekableItemSourceProvider provider, SnapshotPoint point, string path)
    {
        this.provider = provider;
        this.point = point;
        this.path = path;
    }

    public string DisplayName => "Text resource";

    public IEnumerable<IPeekRelationship> Relationships => new[] { PredefinedPeekRelationships.Definitions };

    public IPeekResultSource GetOrCreateResultSource(string relationshipName) => new LayoutPeekResultSource(this.provider, this.point, this.path);
}

internal sealed class LayoutPeekResultSource : IPeekResultSource
{
    private readonly LayoutPeekableItemSourceProvider provider;
    private readonly SnapshotPoint point;
    private readonly string path;

    public LayoutPeekResultSource(LayoutPeekableItemSourceProvider provider, SnapshotPoint point, string path)
    {
        this.provider = provider;
        this.point = point;
        this.path = path;
    }

    /// <summary>Runs on a background thread, where waiting for the server is allowed.</summary>
    public void FindResults(string relationshipName, IPeekResultCollection resultCollection, CancellationToken cancellationToken, IFindPeekResultsCallback callback)
    {
        if (relationshipName != PredefinedPeekRelationships.Definitions.Name)
        {
            return;
        }

        try
        {
            JArray locations = this.provider.JoinableTaskContext.Factory.Run(
                () => LayoutDefinitions.FindAsync(this.provider.Server, this.point, this.path, cancellationToken));
            foreach (JToken location in locations)
            {
                string? file = LayoutDefinitions.PathOf(location);
                JToken? range = location["range"];
                if (file is null || range is null)
                {
                    continue;
                }

                int startLine = (int?)range["start"]?["line"] ?? 0;
                int startCharacter = (int?)range["start"]?["character"] ?? 0;
                int endLine = (int?)range["end"]?["line"] ?? startLine;
                int endCharacter = (int?)range["end"]?["character"] ?? startCharacter;
                string name = Path.GetFileName(file);
                string folder = Path.GetFileName(Path.GetDirectoryName(file) ?? string.Empty);
                PeekResultDisplayInfo display = new(label: $"{name} ({folder})", labelTooltip: file, title: name, titleTooltip: file);
                resultCollection.Add(this.provider.PeekResultFactory.Create(display, file, startLine, startCharacter, endLine, endCharacter, startLine, startCharacter));
            }
        }
        catch (OperationCanceledException)
        {
            // Peek was closed before the server answered.
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            Log.Write($"Peek failed: {exception.GetType().Name}");
            callback.ReportFailure(exception);
        }
    }
}
