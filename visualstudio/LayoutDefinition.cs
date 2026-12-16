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
using Microsoft.VisualStudio.Text.Editor.Commanding;
using Microsoft.VisualStudio.Text.Editor.Commanding.Commands;
using Microsoft.VisualStudio.Threading;
using Microsoft.VisualStudio.Utilities;
using Newtonsoft.Json.Linq;

/// <summary>
/// Go to definition and find all references on a text id, shown in Peek. Definition (F12, Alt+F12) works in a layout and
/// leads to the id's entries in the resource files its texts come from, the preview language's first, from the server's
/// `textDocument/definition`. References (Shift+F12) works in a layout and on an entry's id in one of the app's resource
/// files, and lists the entries and then every layout that uses the id, from `textDocument/references`. Peek opens each
/// result inside the current file, and the file can be promoted to a tab of its own from there. Opening a file in a tab,
/// or filling the Find All References window, would take Visual Studio's Shell API, which the extension does not
/// reference.
/// </summary>
internal static class LayoutDefinitions
{
    /// <summary>How long F12 and Shift+F12 wait for the server before leaving the command to Visual Studio.</summary>
    public const int TimeoutMilliseconds = 2000;

    /// <summary>The server's locations for the point, or an empty array when it is not on an id.</summary>
    public static async Task<JArray> FindAsync(LayoutServer server, SnapshotPoint point, string path, string relationshipName, CancellationToken cancellationToken)
    {
        (int line, int character) = LayoutFiles.PositionOf(point);
        bool references = relationshipName == ReferencesRelationship.Instance.Name;
        JObject parameters = new() { ["position"] = new JObject { ["line"] = line, ["character"] = character } };
        if (references)
        {
            parameters["context"] = new JObject { ["includeDeclaration"] = true };
        }

        JToken? locations = await server.RequestAsync(
            point.Snapshot,
            path,
            references ? "textDocument/references" : "textDocument/definition",
            parameters,
            cancellationToken).ConfigureAwait(false);
        return locations as JArray ?? new JArray();
    }

    /// <summary>Whether a relationship can be asked about in the file: definitions in layouts, references also in the app's resource files.</summary>
    public static bool Supports(string relationshipName, string? path) =>
        relationshipName == PredefinedPeekRelationships.Definitions.Name
            ? LayoutFiles.IsLayout(path)
            : relationshipName == ReferencesRelationship.Instance.Name && (LayoutFiles.IsLayout(path) || LayoutFiles.IsAppResource(path));

    /// <summary>
    /// Runs on the UI thread for F12 or Shift+F12 and must answer whether it took the command, so it waits for the server,
    /// which answers in milliseconds, for at most <see cref="TimeoutMilliseconds"/>. When the caret is on an id it opens
    /// Peek, and Visual Studio does nothing else.
    /// </summary>
    public static bool TryPeek(EditorCommandArgs args, string relationshipName, LayoutServer server, IPeekBroker peekBroker, JoinableTaskContext joinableTaskContext)
    {
        string? path = LayoutFiles.PathOf(args.SubjectBuffer);
        SnapshotPoint? caret = args.TextView.Caret.Position.Point.GetPoint(args.SubjectBuffer, PositionAffinity.Successor);
        if (!Supports(relationshipName, path) || caret is null)
        {
            return false;
        }

        using CancellationTokenSource timeout = new(TimeoutMilliseconds);
        JArray locations;
        try
        {
            locations = joinableTaskContext.Factory.Run(() => FindAsync(server, caret.Value, path!, relationshipName, timeout.Token));
        }
        catch (OperationCanceledException)
        {
            return false;
        }

        if (locations.Count == 0)
        {
            return false;
        }

        peekBroker.TriggerPeekSession(args.TextView, relationshipName);
        return true;
    }

    /// <summary>The file path of a `file:` URI from the server.</summary>
    public static string? PathOf(JToken location) =>
        Uri.TryCreate((string?)location["uri"], UriKind.Absolute, out Uri? uri) && uri.IsFile ? uri.LocalPath : null;

    /// <summary>
    /// The label of a result in Peek's list: the file name and its folder, or for a layout its layout set, since every
    /// layout's own folder is called layouts.
    /// </summary>
    public static string LabelOf(string file)
    {
        string? folder = Path.GetDirectoryName(file);
        string folderName = Path.GetFileName(folder ?? string.Empty);
        if (folderName.Equals("layouts", StringComparison.OrdinalIgnoreCase))
        {
            folderName = Path.GetFileName(Path.GetDirectoryName(folder ?? string.Empty) ?? string.Empty);
        }

        return $"{Path.GetFileName(file)} ({folderName})";
    }
}

/// <summary>Peek has no predefined relationship for references, so the extension names its own.</summary>
internal sealed class ReferencesRelationship : IPeekRelationship
{
    public static readonly ReferencesRelationship Instance = new();

    public string Name => "AltinnCustomComponents.References";

    public string DisplayName => "References";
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

    public bool ExecuteCommand(GoToDefinitionCommandArgs args, CommandExecutionContext executionContext) =>
        LayoutDefinitions.TryPeek(args, PredefinedPeekRelationships.Definitions.Name, this.Server, this.PeekBroker, this.JoinableTaskContext);
}

/// <summary>
/// Takes Shift+F12 on an id in a layout, or on an entry's id in one of the app's resource files, and opens Peek with the
/// layouts that use it. Anything else is left to Visual Studio.
/// </summary>
[Export(typeof(ICommandHandler))]
[ContentType("JSON")]
[Name("Altinn Custom Components find all references")]
internal sealed class LayoutFindReferencesHandler : ICommandHandler<FindReferencesCommandArgs>
{
    [Import]
    internal LayoutServer Server { get; set; } = null!;

    [Import]
    internal IPeekBroker PeekBroker { get; set; } = null!;

    [Import]
    internal JoinableTaskContext JoinableTaskContext { get; set; } = null!;

    public string DisplayName => "Altinn Custom Components find all references";

    public CommandState GetCommandState(FindReferencesCommandArgs args) => CommandState.Unspecified;

    public bool ExecuteCommand(FindReferencesCommandArgs args, CommandExecutionContext executionContext) =>
        LayoutDefinitions.TryPeek(args, ReferencesRelationship.Instance.Name, this.Server, this.PeekBroker, this.JoinableTaskContext);
}

/// <summary>
/// Gives Peek Definition (Alt+F12, and F12 through the handler above) the entries of the id under the caret, and the
/// references relationship (Shift+F12 through the handler above) its uses.
/// </summary>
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
    /// Runs on the UI thread and cannot wait for the server, so it offers an item for any point in a file the relationship
    /// is supported in. Whether the point is on an id is found in <see cref="LayoutPeekResultSource.FindResults"/>.
    /// </summary>
    public void AugmentPeekSession(IPeekSession session, IList<IPeekableItem> peekableItems)
    {
        string? path = LayoutFiles.PathOf(this.buffer);
        SnapshotPoint? point = session.GetTriggerPoint(this.buffer.CurrentSnapshot);
        if (!LayoutDefinitions.Supports(session.RelationshipName, path) || point is null)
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

    public IEnumerable<IPeekRelationship> Relationships => new IPeekRelationship[] { PredefinedPeekRelationships.Definitions, ReferencesRelationship.Instance };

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
        if (!LayoutDefinitions.Supports(relationshipName, this.path))
        {
            return;
        }

        try
        {
            JArray locations = this.provider.JoinableTaskContext.Factory.Run(
                () => LayoutDefinitions.FindAsync(this.provider.Server, this.point, this.path, relationshipName, cancellationToken));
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
                PeekResultDisplayInfo display = new(label: LayoutDefinitions.LabelOf(file), labelTooltip: file, title: name, titleTooltip: file);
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
